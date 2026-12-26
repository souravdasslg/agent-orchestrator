// Fork addition (Specs): the short layer of a spec: its Summary and Outline sections, read first by people and agents.
package specs

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

const (
	summaryHeading = "Summary"
	outlineHeading = "Outline"
	// A first sentence longer than this ends at its last semicolon or colon before that, unless little would be left.
	longSentence = 180
	leastLeft    = 40
)

// ShortRule is one rule said in a plain sentence.
type ShortRule struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// ShortPart is a group of rules under one heading. An empty heading holds the rules no heading covers.
type ShortPart struct {
	Heading string      `json:"heading,omitempty"`
	Rules   []ShortRule `json:"rules"`
}

// ShortVersion is what a feature does in a sentence or two, then every rule in one sentence.
type ShortVersion struct {
	Summary string
	Parts   []ShortPart
}

var (
	outlineBullet = regexp.MustCompile(`^([ \t]*)[-*][ \t]+(.+?)[ \t]*$`)
	outlineRule   = regexp.MustCompile(`^(R-[1-9]\d*)(?:[ \t]+(.+))?$`)
	// citation is a bracket that names a rule, a file or a route, which a plain sentence does without.
	citation     = regexp.MustCompile(`\s*\((?:[FRD]-\d+[^()]*|[^()]*\b[\w/-]+\.(?:md|dart|go|py|rb|rs|kt|swift|java|[jt]sx?|json|ya?ml)\b[^()]*|(?:GET|POST|PUT|PATCH|DELETE) [^()]*)\)`)
	abbreviation = regexp.MustCompile(`(?i)(?:^|[\s(])(?:e\.g|i\.e|etc|vs|approx|no|incl)\.$`)
)

func (d *SpecDoc) section(heading string) string {
	for _, s := range d.ExtraSections {
		if strings.EqualFold(strings.TrimSpace(s.Heading), heading) {
			return strings.TrimSpace(s.Body)
		}
	}
	return ""
}

// HasShortVersion reports whether someone wrote a short layer for the spec.
func (d *SpecDoc) HasShortVersion() bool {
	return d.section(outlineHeading) != ""
}

func (d *SpecDoc) summary() string {
	if text := d.section(summaryHeading); text != "" {
		return text
	}
	return FirstSentence(d.Why)
}

// Short returns the short layer. What the spec does not say in short is taken from its first sentences.
func (d *SpecDoc) Short() ShortVersion {
	out := ShortVersion{Summary: d.summary()}
	texts := make(map[string]string, len(d.Requirements))
	for _, r := range d.Requirements {
		texts[r.ID] = r.Text
	}
	for _, part := range parseOutline(d.section(outlineHeading)) {
		kept := part.Rules[:0]
		for _, r := range part.Rules {
			text, open := texts[r.ID]
			if !open {
				continue
			}
			delete(texts, r.ID)
			if r.Text == "" {
				r.Text = FirstSentence(text)
			}
			kept = append(kept, r)
		}
		if part.Rules = kept; len(kept) > 0 {
			out.Parts = append(out.Parts, part)
		}
	}
	var rest []ShortRule
	for _, r := range d.Requirements {
		if text, open := texts[r.ID]; open {
			rest = append(rest, ShortRule{ID: r.ID, Text: FirstSentence(text)})
		}
	}
	if len(rest) > 0 {
		out.Parts = append(out.Parts, ShortPart{Rules: rest})
	}
	return out
}

func parseOutline(body string) []ShortPart {
	var parts []ShortPart
	type level struct {
		indent int
		name   string
	}
	var trail []level
	partFor := func() *ShortPart {
		names := make([]string, 0, len(trail))
		for _, l := range trail {
			names = append(names, l.name)
		}
		heading := strings.Join(names, " › ")
		i := slices.IndexFunc(parts, func(p ShortPart) bool { return p.Heading == heading })
		if i < 0 {
			parts = append(parts, ShortPart{Heading: heading})
			i = len(parts) - 1
		}
		return &parts[i]
	}
	for _, line := range strings.Split(body, "\n") {
		m := outlineBullet.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		indent := len(strings.ReplaceAll(m[1], "\t", "    "))
		for len(trail) > 0 && trail[len(trail)-1].indent >= indent {
			trail = trail[:len(trail)-1]
		}
		if rule := outlineRule.FindStringSubmatch(m[2]); rule != nil {
			part := partFor()
			part.Rules = append(part.Rules, ShortRule{ID: rule[1], Text: rule[2]})
			continue
		}
		trail = append(trail, level{indent, m[2]})
	}
	return parts
}

func (v ShortVersion) markdown() string {
	var b strings.Builder
	b.WriteString("## " + summaryHeading + "\n\n" + strings.TrimSpace(v.Summary) + "\n\n## " + outlineHeading + "\n\n")
	for _, part := range v.Parts {
		indent := ""
		if part.Heading != "" {
			b.WriteString("- " + oneLine(part.Heading) + "\n")
			indent = "  "
		}
		for _, r := range part.Rules {
			b.WriteString(indent + "- " + r.ID + " " + oneLine(r.Text) + "\n")
		}
	}
	return b.String()
}

// WithShort puts a short layer into a spec's text and refuses it unless every other word stays the
// same and every rule is in the outline exactly once.
func WithShort(content string, v ShortVersion) (string, error) {
	before, err := Parse(content)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(v.Summary) == "" {
		return "", fmt.Errorf("the summary is empty")
	}
	// Rules without a heading come first, or they would read as part of the heading above them.
	v.Parts = slices.Clone(v.Parts)
	slices.SortStableFunc(v.Parts, func(a, b ShortPart) int {
		return btoi(a.Heading != "") - btoi(b.Heading != "")
	})
	seen := map[string]int{}
	for _, part := range v.Parts {
		for _, r := range part.Rules {
			seen[r.ID]++
		}
	}
	for _, r := range before.Requirements {
		switch seen[r.ID] {
		case 1:
			delete(seen, r.ID)
		case 0:
			return "", fmt.Errorf("%s is missing", r.ID)
		default:
			return "", fmt.Errorf("%s is there more than once", r.ID)
		}
	}
	for id := range seen {
		return "", fmt.Errorf("this spec has no %s", id)
	}

	kept, at := withoutShort(content)
	text := strings.Join(kept[:at], "") + v.markdown() + "\n" + strings.Join(kept[at:], "")
	after, err := Parse(text)
	if err != nil {
		return "", err
	}
	if !sameButShort(before, after) {
		return "", fmt.Errorf("the short version would change the rest of the spec")
	}
	return text, nil
}

// withoutShort returns the lines of a spec without its short layer, and where a new one belongs.
func withoutShort(content string) ([]string, int) {
	lines := strings.SplitAfter(withFinalNewline(content), "\n")
	kept := make([]string, 0, len(lines))
	at, dropping := -1, false
	fences, inFront := 0, true
	var fenceChar byte
	fenceLen := 0
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if inFront {
			if trimmed == "---" {
				fences++
				inFront = fences < 2
			}
			kept = append(kept, line)
			continue
		}
		if fenceChar != 0 {
			if isClosingFence(trimmed, fenceChar, fenceLen) {
				fenceChar = 0
			}
		} else if c, n := openingFence(trimmed); n >= 3 {
			fenceChar, fenceLen = c, n
		} else if m := h2HeadingRegex.FindStringSubmatch(strings.TrimRight(line, "\r\n")); m != nil {
			heading := strings.TrimSpace(m[1])
			dropping = strings.EqualFold(heading, summaryHeading) || strings.EqualFold(heading, outlineHeading)
			if at < 0 {
				at = len(kept)
			}
		}
		if !dropping {
			kept = append(kept, line)
		}
	}
	if at < 0 {
		at = len(kept)
	}
	return kept, at
}

func sameButShort(a, b *SpecDoc) bool {
	strip := func(d *SpecDoc) SpecDoc {
		out := *d
		out.ExtraSections = nil
		for _, s := range d.ExtraSections {
			if !strings.EqualFold(s.Heading, summaryHeading) && !strings.EqualFold(s.Heading, outlineHeading) {
				out.ExtraSections = append(out.ExtraSections, s)
			}
		}
		return out
	}
	x, y := strip(a), strip(b)
	return Format(&x) == Format(&y)
}

// RuleInput is an exact rule in parts, so that every spec writes them down the same way.
type RuleInput struct {
	Text       string   `json:"text"`
	Exceptions []string `json:"exceptions,omitempty"`
	Gap        string   `json:"gap,omitempty"`
	Files      []string `json:"files,omitempty"`
}

// RuleText writes a rule the way specs keep it: the rule, its exceptions, what is not right yet, its files.
func RuleText(r RuleInput) string {
	lines := []string{oneLine(r.Text)}
	for _, e := range r.Exceptions {
		if e = oneLine(e); e != "" {
			lines = append(lines, "- "+strings.TrimPrefix(e, "- "))
		}
	}
	if gap := oneLine(r.Gap); gap != "" {
		lines = append(lines, "Known gap: "+gap)
	}
	if len(r.Files) > 0 {
		quoted := make([]string, 0, len(r.Files))
		for _, f := range r.Files {
			quoted = append(quoted, "`"+f+"`")
		}
		lines = append(lines, strings.Join(quoted, ", "))
	}
	return strings.Join(lines, "\n")
}

// FirstSentence is the first whole sentence of a text, never cut off in the middle.
func FirstSentence(text string) string {
	if at := strings.Index(text, "\n- "); at >= 0 {
		text = text[:at]
	}
	text = strings.ReplaceAll(citation.ReplaceAllString(oneLine(text), ""), "`", "")
	ends := breaks(text, ".!?")
	end := len(text)
	if len(ends) > 0 {
		end = ends[0]
	}
	if end > longSentence {
		for _, cut := range breaks(text[:end], ";:") {
			if cut >= leastLeft && cut <= longSentence {
				end = cut
			}
		}
	}
	return strings.TrimRight(text[:end], " .;:")
}

// breaks lists where a text could end: after a mark that is not inside brackets or quotes.
func breaks(text, marks string) []int {
	var out []int
	brackets, quoted := 0, false
	for i, r := range text {
		switch r {
		case '(':
			brackets++
		case ')':
			brackets = max(0, brackets-1)
		case '"':
			quoted = !quoted
		case '“':
			quoted = true
		case '”':
			quoted = false
		}
		if i == 0 || i+1 >= len(text) || brackets > 0 || quoted || !strings.ContainsRune(marks, r) || text[i+1] != ' ' || abbreviation.MatchString(text[:i+1]) {
			continue
		}
		out = append(out, i+1)
	}
	return out
}

func oneLine(text string) string {
	return strings.Join(strings.Fields(text), " ")
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}
