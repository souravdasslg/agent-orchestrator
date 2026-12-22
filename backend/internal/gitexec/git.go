// Fork addition (Specs): hook-free git runner for spec history, diffs, status, and single-path commits.
package gitexec

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// FileCommit defines the FileCommit type.
type FileCommit struct {
	SHA       string    `json:"sha"`
	ShortSHA  string    `json:"shortSha"`
	Subject   string    `json:"subject"`
	Author    string    `json:"author"`
	Timestamp time.Time `json:"timestamp"`
}

func command(ctx context.Context, root string, args ...string) *exec.Cmd {
	global := make([]string, 0, 14+len(args))
	global = append(global,
		"--no-pager",
		"--no-optional-locks",
		"-c", "core.hooksPath="+os.DevNull,
		"-c", "core.fsmonitor=false",
		"-c", "commit.gpgsign=false",
		"-c", "core.quotePath=false",
		"-C", root,
	)
	cmd := process.CommandContext(ctx, "git", append(global, args...)...)
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=Never")
	return cmd
}

func run(ctx context.Context, root string, args ...string) (string, error) {
	cmd := command(ctx, root, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = strings.TrimSpace(stdout.String())
		}
		if msg != "" {
			return stdout.String(), fmt.Errorf("git %s: %s: %w", strings.Join(args, " "), msg, err)
		}
		return stdout.String(), fmt.Errorf("git %s: %w", strings.Join(args, " "), err)
	}
	return stdout.String(), nil
}

// Run handles Run.
func Run(ctx context.Context, root string, args ...string) (string, error) {
	out, err := run(ctx, root, args...)
	if err != nil {
		return "", err
	}
	return out, nil
}

// DiffNoIndex runs git diff --no-index treating exit code 1 as a valid diff.
func DiffNoIndex(ctx context.Context, root, oldPath, newPath string) (string, error) {
	out, err := run(ctx, root, "diff", "--no-index", "--no-ext-diff", "--", oldPath, newPath)
	var exitErr *exec.ExitError
	if err != nil && (!errors.As(err, &exitErr) || exitErr.ExitCode() != 1) {
		return "", err
	}
	return out, nil
}

// CurrentBranch handles CurrentBranch.
func CurrentBranch(ctx context.Context, root string) (string, error) {
	out, err := Run(ctx, root, "rev-parse", "--abbrev-ref", "HEAD")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// HeadSHA returns the full commit SHA of HEAD.
func HeadSHA(ctx context.Context, root string) (string, error) {
	out, err := Run(ctx, root, "rev-parse", "HEAD")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// HeadShortSHA handles HeadShortSHA.
func HeadShortSHA(ctx context.Context, root string) (string, error) {
	out, err := Run(ctx, root, "rev-parse", "--short", "HEAD")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// PathHeadShortSHA returns the short SHA of the latest commit touching pathspec.
func PathHeadShortSHA(ctx context.Context, root, pathspec string) (string, error) {
	out, err := Run(ctx, root, "log", "-n", "1", "--format=%h", "--", pathspec)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// ValidateRef rejects git option flags and revision syntax that could be misinterpreted.
func ValidateRef(ref string) error {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return fmt.Errorf("git ref is empty")
	}
	if strings.HasPrefix(ref, "-") || strings.Contains(ref, "..") || strings.Contains(ref, "@{") || strings.ContainsAny(ref, " \t\r\n:\x00\\") {
		return fmt.Errorf("invalid git ref %q", ref)
	}
	for i := 0; i < len(ref); i++ {
		c := ref[i]
		if c < 0x21 || c == 0x7f {
			return fmt.Errorf("invalid git ref %q", ref)
		}
	}
	return nil
}

// StatusPorcelainPaths handles StatusPorcelainPaths.
func StatusPorcelainPaths(ctx context.Context, root, pathspec string) (map[string]string, error) {
	args := []string{"status", "--porcelain", "-uall"}
	if strings.TrimSpace(pathspec) != "" {
		args = append(args, "--", pathspec)
	}
	out, err := Run(ctx, root, args...)
	if err != nil {
		return nil, err
	}
	dirty := make(map[string]string)
	for _, rawLine := range strings.Split(out, "\n") {
		if len(rawLine) < 4 {
			continue
		}
		code := strings.TrimSpace(rawLine[:2])
		pathPart := strings.TrimSpace(rawLine[3:])
		if idx := strings.Index(pathPart, " -> "); idx >= 0 {
			pathPart = pathPart[idx+4:]
		}
		pathPart = strings.Trim(pathPart, "\"")
		pathPart = strings.ReplaceAll(pathPart, "\\", "/")
		if pathPart != "" {
			dirty[pathPart] = code
		}
	}
	return dirty, nil
}

// LogFile handles LogFile.
func LogFile(ctx context.Context, root, relPath string, limit int) ([]FileCommit, error) {
	if limit <= 0 {
		limit = 50
	}
	const sep = "\x1f"
	const recSep = "\x1e"
	format := "%H" + sep + "%h" + sep + "%s" + sep + "%an" + sep + "%aI" + recSep
	out, err := Run(ctx, root, "log", "--follow", "-n", strconv.Itoa(limit), "--format="+format, "--", relPath)
	if err != nil {
		return nil, err
	}
	commits := []FileCommit{}
	for _, rec := range strings.Split(out, recSep) {
		rec = strings.TrimSpace(rec)
		if rec == "" {
			continue
		}
		parts := strings.Split(rec, sep)
		if len(parts) < 5 {
			continue
		}
		ts, _ := time.Parse(time.RFC3339, strings.TrimSpace(parts[4]))
		commits = append(commits, FileCommit{
			SHA:       strings.TrimSpace(parts[0]),
			ShortSHA:  strings.TrimSpace(parts[1]),
			Subject:   strings.TrimSpace(parts[2]),
			Author:    strings.TrimSpace(parts[3]),
			Timestamp: ts.UTC(),
		})
	}
	return commits, nil
}

// ShowFile handles ShowFile.
func ShowFile(ctx context.Context, root, ref, relPath string) (string, error) {
	if err := ValidateRef(ref); err != nil {
		return "", err
	}
	return Run(ctx, root, "show", fmt.Sprintf("%s:%s", strings.TrimSpace(ref), relPath))
}

// DiffFile handles DiffFile.
func DiffFile(ctx context.Context, root, refA, refB, relPath string) (string, error) {
	if strings.TrimSpace(refA) == "" {
		refA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
	} else if err := ValidateRef(refA); err != nil {
		return "", err
	}
	if strings.TrimSpace(refB) == "" {
		refB = "HEAD"
	} else if err := ValidateRef(refB); err != nil {
		return "", err
	}
	return Run(ctx, root, "diff", "--no-ext-diff", strings.TrimSpace(refA), strings.TrimSpace(refB), "--", relPath)
}

// CommitPaths handles CommitPaths.
func CommitPaths(ctx context.Context, root, message string, relPaths []string) (string, error) {
	if len(relPaths) == 0 {
		return "", fmt.Errorf("at least one path is required to commit")
	}
	addArgs := append([]string{"add", "--"}, relPaths...)
	if _, err := Run(ctx, root, addArgs...); err != nil {
		return "", err
	}
	commitArgs := append([]string{"commit", "--no-verify", "-m", message, "--"}, relPaths...)
	if _, err := Run(ctx, root, commitArgs...); err != nil {
		resetArgs := append([]string{"reset", "--"}, relPaths...)
		if _, resetErr := Run(ctx, root, resetArgs...); resetErr != nil {
			rmArgs := append([]string{"rm", "--cached", "--"}, relPaths...)
			_, _ = Run(ctx, root, rmArgs...)
		}
		return "", err
	}
	return HeadSHA(ctx, root)
}
