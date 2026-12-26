package specrun

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/sessionartifacts"
)

const (
	excerptLines = 26
	excerptWidth = 160
)

var (
	numberedLine = regexp.MustCompile(`^\s*\d+(?:\t|→)`)
	leadingNoise = regexp.MustCompile(`^\s*(?:$|//|/\*|\*|#|--|<!--|import\b|from\b|package\b|using\b|use\b|export \* from|["'(){}]|["']use )`)
	secretFile   = regexp.MustCompile(`(?i)^(?:\.env(?:\..+)?|.*\.(?:pem|key|p12|pfx|jks|keystore|mobileprovision)|id_(?:rsa|dsa|ecdsa|ed25519)|\.netrc|\.npmrc|\.pypirc|.*(?:secret|credential|password)s?\.[a-z]+|service-?account.*\.json)$`)
	commandBreak = regexp.MustCompile(`&&|\|\||[;|\n]`)
	shellReader  = map[string]bool{"cat": true, "sed": true, "nl": true, "head": true, "tail": true, "bat": true, "less": true}
)

// fileRead is an agent opening one file of the project.
type fileRead struct {
	path   string
	lines  []string
	failed bool
}

// isSecret reports whether a file's text must not be shown, whatever the agent does with it.
func isSecret(rel string) bool {
	return secretFile.MatchString(path.Base(rel)) && !strings.HasSuffix(rel, ".example") && !strings.HasSuffix(rel, ".sample")
}

// readsOf returns the files of the checkout that an activity opened.
func readsOf(a domain.ConversationActivity, root string) []fileRead {
	if root == "" || (a.Kind != domain.ActivityKindMCPTool && a.Kind != domain.ActivityKindCommand) {
		return nil
	}
	var detail struct {
		ToolKind  string `json:"toolKind"`
		Command   string `json:"command"`
		Cwd       string `json:"cwd"`
		Output    string `json:"output"`
		Locations []struct {
			Path string `json:"path"`
		} `json:"locations"`
		Input struct {
			FilePath string `json:"file_path"`
		} `json:"input"`
		Content []struct {
			Content struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"content"`
	}
	if json.Unmarshal(a.Detail, &detail) != nil {
		return nil
	}
	failed := a.Status == domain.ActivityStatusFailed || a.Status == domain.ActivityStatusCancelled
	done := a.Status == domain.ActivityStatusCompleted || a.Status == domain.ActivityStatusRecovered
	var paths []string
	text := detail.Output
	switch {
	case a.Kind == domain.ActivityKindMCPTool && detail.ToolKind == "read":
		if detail.Input.FilePath != "" {
			paths = append(paths, detail.Input.FilePath)
		} else if len(detail.Locations) > 0 {
			paths = append(paths, detail.Locations[0].Path)
		}
		if len(detail.Content) > 0 {
			text = detail.Content[0].Content.Text
		}
	case a.Kind == domain.ActivityKindCommand:
		paths = filesInCommand(detail.Command, detail.Cwd, root)
		if text == "" {
			text = a.CommandOutput
		}
	}
	var out []fileRead
	for i, p := range paths {
		rel, ok := inside(root, detail.Cwd, p)
		if !ok || strings.HasPrefix(rel, ".claude/") || strings.HasPrefix(rel, ".codex/") {
			continue
		}
		read := fileRead{path: rel, failed: failed || isSecret(rel)}
		if done && !read.failed {
			if i == 0 {
				read.lines = excerpt(text)
			}
			if len(read.lines) == 0 {
				read.lines = excerptOfFile(filepath.Join(root, filepath.FromSlash(rel)))
			}
		}
		out = append(out, read)
	}
	return out
}

// inside turns a path into one relative to the checkout, if it is in it.
func inside(root, cwd, p string) (string, bool) {
	if p == "" {
		return "", false
	}
	if cwd != "" && !filepath.IsAbs(p) {
		p = filepath.Join(cwd, p)
	}
	rel, ok := sessionartifacts.RelPath(root, p)
	return rel, ok && rel != "."
}

// fileInside is inside for a path that has to be a regular file.
func fileInside(root, cwd, p string) (string, bool) {
	rel, ok := inside(root, cwd, p)
	if !ok {
		return "", false
	}
	info, err := os.Stat(filepath.Join(root, filepath.FromSlash(rel)))
	return rel, err == nil && info.Mode().IsRegular()
}

// filesInCommand finds the files a shell command prints, for agents that read with cat and sed.
func filesInCommand(command, cwd, root string) []string {
	var out []string
	for _, step := range commandBreak.Split(command, -1) {
		words := strings.Fields(step)
		if len(words) < 2 || !shellReader[path.Base(words[0])] {
			continue
		}
		for _, word := range words[1:] {
			word = strings.Trim(word, `"'`)
			if word == "" || strings.HasPrefix(word, "-") || slices.Contains(out, word) {
				continue
			}
			if _, ok := fileInside(root, cwd, word); ok {
				out = append(out, word)
			}
		}
	}
	return out
}

func excerptOfFile(full string) []string {
	f, err := os.Open(full)
	if err != nil {
		return nil
	}
	defer func() { _ = f.Close() }()
	head, err := io.ReadAll(io.LimitReader(f, 8<<10))
	if err != nil || bytes.IndexByte(head, 0) >= 0 {
		return nil
	}
	return excerpt(strings.ToValidUTF8(string(head), ""))
}

// excerpt picks the lines to show of a file: from the first line that says something.
func excerpt(text string) []string {
	text = strings.TrimSuffix(strings.TrimRight(text, "\n"), "```")
	lines := strings.Split(strings.TrimPrefix(text, "```\n"), "\n")
	start := max(0, slices.IndexFunc(lines, func(line string) bool { return !leadingNoise.MatchString(cleanLine(line)) }))
	var out []string
	for _, line := range lines[start:min(len(lines), start+excerptLines)] {
		out = append(out, cleanLine(line))
	}
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	return out
}

func cleanLine(line string) string {
	line = numberedLine.ReplaceAllString(line, "")
	line = strings.TrimRight(strings.ReplaceAll(line, "\t", "  "), " \r")
	if runes := []rune(line); len(runes) > excerptWidth {
		line = string(runes[:excerptWidth])
	}
	return line
}
