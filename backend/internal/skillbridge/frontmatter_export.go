// Fork addition (Crew). The crew's import from .claude/agents reads the same
// "---" header as a skill, so it shares this package's splitter.
package skillbridge

// SplitFrontmatter separates a Claude markdown file's YAML header from its
// body.
func SplitFrontmatter(data []byte) (front, body []byte, ok bool) {
	return splitFrontmatter(data)
}
