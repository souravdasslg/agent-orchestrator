// Fork addition (Plans): hook-free git runner for plan evidence and text diffs.
package gitexec

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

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

// HeadShortSHA handles HeadShortSHA.
func HeadShortSHA(ctx context.Context, root string) (string, error) {
	out, err := Run(ctx, root, "rev-parse", "--short", "HEAD")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}
