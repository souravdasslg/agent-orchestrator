// Fork addition (Specs): finding the rules about a file or about some words.
package specs

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	mostFeaturesFound = 8
	mostRulesFound    = 12
)

// FindInput is what an agent looks for: words, files it is about to change, or both.
type FindInput struct {
	Words string
	Files []string
}

func (f FindInput) empty() bool { return strings.TrimSpace(f.Words) == "" && len(f.Files) == 0 }

var quotedPath = regexp.MustCompile("`([^`\\s]+)`")

// RuleFiles returns the files a rule names.
func RuleFiles(text string) []string {
	var out []string
	for _, m := range quotedPath.FindAllStringSubmatch(text, -1) {
		if p := m[1]; strings.Contains(p, "/") && !strings.HasPrefix(p, "-") || extension.MatchString(p) {
			if !slices.Contains(out, p) {
				out = append(out, p)
			}
		}
	}
	return out
}

var (
	extension = regexp.MustCompile(`^[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,9}$`)
	fileList  = regexp.MustCompile("(?:^|\\s)(?:`[^`\\s]*[/.][^`\\s]*`(?:,\\s*|\\s+)?)+\\.?\\s*$")
)

// WithoutFiles is the text of a rule without the list of files at its end.
func WithoutFiles(text string) string {
	return strings.TrimSpace(fileList.ReplaceAllString(text, ""))
}

// samePath reports whether two paths can be the same file, where either may leave out leading folders.
func samePath(a, b string) bool {
	return a == b || strings.HasSuffix(a, "/"+b) || strings.HasSuffix(b, "/"+a)
}

// namesFile reports whether a rule's path is the asked file, or lies in the asked folder. Either may be longer.
func namesFile(inRule, asked string) bool {
	asked = strings.TrimPrefix(strings.TrimSuffix(strings.ReplaceAll(asked, "\\", "/"), "/"), "./")
	if asked == "" {
		return false
	}
	return samePath(inRule, asked) || strings.HasPrefix(inRule, asked+"/")
}

// findRules returns the features with rules that name one of the files and hold the words, the best first.
func findRules(specs []CurrentSpec, find FindInput) []SpecOutline {
	words := searchWords(find.Words)
	type hit struct {
		outline SpecOutline
		score   int
	}
	var hits []hit
	best := 0
	for _, spec := range specs {
		outline := outlineOf(spec)
		about := strings.ToLower(outline.Title + " " + outline.Summary)
		scores := map[string]int{}
		for _, r := range spec.Doc.Requirements {
			if len(find.Files) > 0 && !slices.ContainsFunc(RuleFiles(r.Text), func(p string) bool {
				return slices.ContainsFunc(find.Files, func(asked string) bool { return namesFile(p, asked) })
			}) {
				continue
			}
			score, text := 1, strings.ToLower(r.Text)
			own := len(words) == 0
			for _, w := range words {
				if strings.Contains(text, w) {
					score, own = score+3, true
				} else if strings.Contains(about, w) {
					score += 2
				}
			}
			if own {
				scores[r.ID] = score
				best = max(best, score)
			}
		}
		if len(scores) == 0 {
			continue
		}
		top := 0
		for _, part := range spec.Doc.Short().Parts {
			for _, r := range part.Rules {
				if scores[r.ID] > 0 {
					outline.Matches = append(outline.Matches, r)
					top = max(top, scores[r.ID])
				}
			}
		}
		slices.SortStableFunc(outline.Matches, func(a, b ShortRule) int { return scores[b.ID] - scores[a.ID] })
		if top > 0 {
			// With several words, rules that hold only some of them are kept when nothing holds more.
			outline.Matches = slices.DeleteFunc(outline.Matches, func(r ShortRule) bool { return len(words) > 1 && 2*scores[r.ID] < top })
			outline.Matches = outline.Matches[:min(len(outline.Matches), mostRulesFound)]
			hits = append(hits, hit{outline, top})
		}
	}
	hits = slices.DeleteFunc(hits, func(h hit) bool { return len(words) > 0 && 3*h.score < 2*best })
	slices.SortStableFunc(hits, func(a, b hit) int { return b.score - a.score })
	out := make([]SpecOutline, 0, len(hits))
	for _, h := range hits[:min(len(hits), mostFeaturesFound)] {
		out = append(out, h.outline)
	}
	return out
}

func searchWords(text string) []string {
	var out []string
	for _, w := range strings.FieldsFunc(strings.ToLower(text), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		if len(w) > 4 {
			w = strings.TrimSuffix(w, "s")
		}
		if (len(w) > 2 || !isASCII(w)) && !slices.Contains(commonWords, w) && !slices.Contains(out, w) {
			out = append(out, w)
		}
	}
	return out
}

func isASCII(s string) bool {
	return strings.IndexFunc(s, func(r rune) bool { return r > unicode.MaxASCII }) < 0
}

var commonWords = []string{"the", "and", "for", "with", "how", "does", "what", "when", "where", "which", "that", "this", "are", "can", "from", "into", "should", "work", "feature", "rule", "spec"}
