// Fork addition (Crew). The crew's import from .claude/agents reads the same
// "---" header as a skill, so it shares this package's splitter and size cap.
package skillbridge

import (
	"io"
	"os"
	"strings"

	"gopkg.in/yaml.v3"
)

// Document is a markdown file with a skill's kind of header.
type Document struct {
	Name, Description string
	// Body is the text after the header.
	Body string
}

// ReadDocument reads a markdown file with a skill's kind of YAML header, all
// three parts trimmed. ok is false for a file that can't be read, is larger
// than a skill file may be (its body is never cut), or has no valid header.
func ReadDocument(path string) (doc Document, ok bool) {
	file, err := os.Open(path)
	if err != nil {
		return Document{}, false
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, skillFileLimit+1))
	if err != nil || len(data) > skillFileLimit {
		return Document{}, false
	}
	front, body, ok := splitFrontmatter(data)
	if !ok {
		return Document{}, false
	}
	var meta struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
	}
	if yaml.Unmarshal(front, &meta) != nil {
		return Document{}, false
	}
	return Document{Name: strings.TrimSpace(meta.Name), Description: strings.TrimSpace(meta.Description), Body: strings.TrimSpace(string(body))}, true
}
