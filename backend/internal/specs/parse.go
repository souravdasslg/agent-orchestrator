package specs

import (
	"fmt"
	"path"
	"regexp"
	"strconv"
	"strings"
)

// Status defines the Status type.
type Status string

// StatusIdea and related constants.
const (
	StatusIdea     Status = "idea"
	StatusPlanned  Status = "planned"
	StatusBuilding Status = "building"
	StatusShipped  Status = "shipped"
	StatusChanged  Status = "changed"
	StatusRetired  Status = "retired"
)

// ErrorCode defines the ErrorCode type.
type ErrorCode string

// ErrFrontmatterMissing and related constants.
const (
	ErrFrontmatterMissing   ErrorCode = "SPEC_FRONTMATTER_MISSING"
	ErrFrontmatterUnclosed  ErrorCode = "SPEC_FRONTMATTER_UNCLOSED"
	ErrFrontmatterInvalid   ErrorCode = "SPEC_FRONTMATTER_INVALID"
	ErrIDMissing            ErrorCode = "SPEC_ID_MISSING"
	ErrIDInvalid            ErrorCode = "SPEC_ID_INVALID"
	ErrTitleMissing         ErrorCode = "SPEC_TITLE_MISSING"
	ErrStatusInvalid        ErrorCode = "SPEC_STATUS_INVALID"
	ErrLinkInvalid          ErrorCode = "SPEC_LINK_INVALID"
	ErrRequirementIDInvalid ErrorCode = "SPEC_REQUIREMENT_ID_INVALID"
	ErrRequirementDuplicate ErrorCode = "SPEC_REQUIREMENT_DUPLICATE"
	ErrRequirementTextEmpty ErrorCode = "SPEC_REQUIREMENT_TEXT_EMPTY"
	ErrPathInvalid          ErrorCode = "SPEC_PATH_INVALID"
)

// ParseError defines the ParseError type.
type ParseError struct {
	Code    ErrorCode `json:"code"`
	Message string    `json:"message"`
	Line    int       `json:"line,omitempty"`
}

func (e *ParseError) Error() string {
	if e.Line > 0 {
		return fmt.Sprintf("%s (line %d): %s", e.Code, e.Line, e.Message)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// Requirement defines the Requirement type.
type Requirement struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// Section defines the Section type.
type Section struct {
	Heading string `json:"heading"`
	Body    string `json:"body"`
}

// SpecDoc defines the SpecDoc type.
type SpecDoc struct {
	ID            string        `json:"id"`
	Title         string        `json:"title"`
	Status        Status        `json:"status"`
	Owner         string        `json:"owner,omitempty"`
	PartOf        string        `json:"part_of,omitempty"`
	Needs         []string      `json:"needs"`
	Replaces      []string      `json:"replaces"`
	Preamble      string        `json:"preamble,omitempty"`
	Why           string        `json:"why"`
	Requirements  []Requirement `json:"requirements"`
	NotInFeature  string        `json:"not_in_feature"`
	ExtraSections []Section     `json:"extra_sections"`
}

var (
	featureIDPattern     = regexp.MustCompile(`^F-([1-9]\d*)$`)
	requirementIDPattern = regexp.MustCompile(`^R-([1-9]\d*)$`)
	slugSegmentPattern   = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	frontmatterKeyRegex  = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$`)
	h2HeadingRegex       = regexp.MustCompile(`^##[ \t]+(.+?)[ \t]*$`)
	bulletRegex          = regexp.MustCompile(`^[-*][ \t]+(.*)$`)
	nonSlugCharsRegex    = regexp.MustCompile(`[^a-z0-9]+`)
)

// ValidStatus handles ValidStatus.
func ValidStatus(s string) bool {
	switch Status(s) {
	case StatusIdea, StatusPlanned, StatusBuilding, StatusShipped, StatusChanged, StatusRetired:
		return true
	default:
		return false
	}
}

// ParseFeatureID handles ParseFeatureID.
func ParseFeatureID(id string) (int, bool) {
	m := featureIDPattern.FindStringSubmatch(strings.TrimSpace(id))
	if m == nil {
		return 0, false
	}
	n, err := strconv.Atoi(m[1])
	if err != nil || n < 1 {
		return 0, false
	}
	return n, true
}

// ParseRequirementID handles ParseRequirementID.
func ParseRequirementID(id string) (int, bool) {
	m := requirementIDPattern.FindStringSubmatch(strings.TrimSpace(id))
	if m == nil {
		return 0, false
	}
	n, err := strconv.Atoi(m[1])
	if err != nil || n < 1 {
		return 0, false
	}
	return n, true
}

// FormatFeatureID handles FormatFeatureID.
func FormatFeatureID(n int) string {
	return fmt.Sprintf("F-%d", n)
}

// FormatRequirementID handles FormatRequirementID.
func FormatRequirementID(n int) string {
	return fmt.Sprintf("R-%d", n)
}

// NextFeatureID handles NextFeatureID.
func NextFeatureID(highest int) string {
	if highest < 0 {
		highest = 0
	}
	return FormatFeatureID(highest + 1)
}

// NextRequirementID handles NextRequirementID.
func NextRequirementID(highest int) string {
	if highest < 0 {
		highest = 0
	}
	return FormatRequirementID(highest + 1)
}

// Slugify handles Slugify.
func Slugify(text string) string {
	s := strings.ToLower(strings.TrimSpace(text))
	s = nonSlugCharsRegex.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		return "feature"
	}
	return s
}

// FeatureFilePath handles FeatureFilePath.
func FeatureFilePath(area, slug string) string {
	return path.Join("specs", "features", area, slug+".md")
}

// ValidateFeaturePath handles ValidateFeaturePath.
func ValidateFeaturePath(relPath string) (string, string, *ParseError) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(relPath), "\\", "/")
	if cleaned == "" || strings.HasPrefix(cleaned, "/") || strings.Contains(cleaned, "..") {
		return "", "", &ParseError{Code: ErrPathInvalid, Message: "spec path must be relative under specs/features/<area>/<slug>.md"}
	}
	parts := strings.Split(cleaned, "/")
	if len(parts) != 4 || parts[0] != "specs" || parts[1] != "features" || !strings.HasSuffix(parts[3], ".md") {
		return "", "", &ParseError{Code: ErrPathInvalid, Message: "spec path must match specs/features/<area>/<slug>.md"}
	}
	area := parts[2]
	slug := strings.TrimSuffix(parts[3], ".md")
	if !slugSegmentPattern.MatchString(area) || !slugSegmentPattern.MatchString(slug) {
		return "", "", &ParseError{Code: ErrPathInvalid, Message: "area and slug must use lowercase letters, digits, and hyphens"}
	}
	return area, slug, nil
}

// Parse handles Parse.
func Parse(content string) (*SpecDoc, error) {
	text := strings.TrimPrefix(content, "\uFEFF")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	lines := strings.Split(text, "\n")

	if len(lines) == 0 || strings.TrimRight(lines[0], " \t") != "---" {
		return nil, &ParseError{Code: ErrFrontmatterMissing, Message: "missing opening frontmatter delimiter", Line: 1}
	}

	closeIdx := -1
	for i := 1; i < len(lines); i++ {
		if strings.TrimRight(lines[i], " \t") == "---" {
			closeIdx = i
			break
		}
	}
	if closeIdx == -1 {
		return nil, &ParseError{Code: ErrFrontmatterUnclosed, Message: "unclosed frontmatter delimiter", Line: 1}
	}

	doc := &SpecDoc{
		Needs:         []string{},
		Replaces:      []string{},
		Requirements:  []Requirement{},
		ExtraSections: []Section{},
	}

	if err := parseFrontmatter(lines[1:closeIdx], doc); err != nil {
		return nil, err
	}
	if err := validateFrontmatter(doc); err != nil {
		return nil, err
	}

	bodyLines := lines[closeIdx+1:]
	if err := parseBody(bodyLines, closeIdx+2, doc); err != nil {
		return nil, err
	}

	return doc, nil
}

func parseFrontmatter(lines []string, doc *SpecDoc) *ParseError {
	i := 0
	for i < len(lines) {
		rawLine := lines[i]
		lineNum := i + 2
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			i++
			continue
		}
		if strings.HasPrefix(rawLine, " ") || strings.HasPrefix(rawLine, "\t") {
			return &ParseError{Code: ErrFrontmatterInvalid, Message: "unexpected indentation in frontmatter", Line: lineNum}
		}
		m := frontmatterKeyRegex.FindStringSubmatch(rawLine)
		if m == nil {
			return &ParseError{Code: ErrFrontmatterInvalid, Message: "invalid frontmatter entry", Line: lineNum}
		}
		key := m[1]
		val := strings.TrimSpace(m[2])

		switch key {
		case "needs", "replaces":
			items, nextIdx, err := parseListField(lines, i, val, lineNum)
			if err != nil {
				return err
			}
			if key == "needs" {
				doc.Needs = items
			} else {
				doc.Replaces = items
			}
			i = nextIdx
		case "id", "title", "status", "owner", "part_of":
			if val == "" && i+1 < len(lines) && (strings.HasPrefix(lines[i+1], " ") || strings.HasPrefix(lines[i+1], "\t")) {
				return &ParseError{Code: ErrFrontmatterInvalid, Message: fmt.Sprintf("scalar field %q cannot have indented block", key), Line: lineNum}
			}
			scalar, err := parseScalar(val, lineNum)
			if err != nil {
				return err
			}
			switch key {
			case "id":
				doc.ID = scalar
			case "title":
				doc.Title = scalar
			case "status":
				doc.Status = Status(scalar)
			case "owner":
				doc.Owner = scalar
			case "part_of":
				doc.PartOf = scalar
			}
			i++
		default:
			i++
			for i < len(lines) {
				next := lines[i]
				if strings.TrimSpace(next) == "" || strings.HasPrefix(next, " ") || strings.HasPrefix(next, "\t") {
					i++
					continue
				}
				break
			}
		}
	}
	return nil
}

func parseListField(lines []string, idx int, rawVal string, lineNum int) ([]string, int, *ParseError) {
	if rawVal != "" {
		if !strings.HasPrefix(rawVal, "[") || !strings.HasSuffix(rawVal, "]") {
			return nil, idx + 1, &ParseError{Code: ErrFrontmatterInvalid, Message: "list field must be an inline array or indented block list", Line: lineNum}
		}
		inner := strings.TrimSpace(rawVal[1 : len(rawVal)-1])
		if inner == "" {
			return []string{}, idx + 1, nil
		}
		rawItems, err := splitInlineArray(inner, lineNum)
		if err != nil {
			return nil, idx + 1, err
		}
		out := make([]string, 0, len(rawItems))
		for _, item := range rawItems {
			s, err := parseScalar(strings.TrimSpace(item), lineNum)
			if err != nil {
				return nil, idx + 1, err
			}
			if s != "" {
				out = append(out, s)
			}
		}
		return out, idx + 1, nil
	}

	out := []string{}
	next := idx + 1
	for next < len(lines) {
		line := lines[next]
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, "#") {
			next++
			continue
		}
		if !strings.HasPrefix(line, " ") && !strings.HasPrefix(line, "\t") {
			break
		}
		if !strings.HasPrefix(t, "- ") && t != "-" {
			return nil, next, &ParseError{Code: ErrFrontmatterInvalid, Message: "expected list item starting with '- '", Line: next + 2}
		}
		itemRaw := strings.TrimSpace(strings.TrimPrefix(t, "-"))
		s, err := parseScalar(itemRaw, next+2)
		if err != nil {
			return nil, next, err
		}
		if s != "" {
			out = append(out, s)
		}
		next++
	}
	return out, next, nil
}

func splitInlineArray(inner string, lineNum int) ([]string, *ParseError) {
	items := []string{}
	var cur strings.Builder
	var quote byte
	escaped := false

	for i := 0; i < len(inner); i++ {
		ch := inner[i]
		if quote != 0 {
			cur.WriteByte(ch)
			if quote == '"' && escaped {
				escaped = false
				continue
			}
			if quote == '"' && ch == '\\' {
				escaped = true
				continue
			}
			if ch == quote {
				quote = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' {
			quote = ch
			cur.WriteByte(ch)
			continue
		}
		if ch == '[' || ch == ']' {
			return nil, &ParseError{Code: ErrFrontmatterInvalid, Message: "nested brackets are not allowed in inline list", Line: lineNum}
		}
		if ch == ',' {
			items = append(items, cur.String())
			cur.Reset()
			continue
		}
		cur.WriteByte(ch)
	}
	if quote != 0 {
		return nil, &ParseError{Code: ErrFrontmatterInvalid, Message: "unterminated quote in inline list", Line: lineNum}
	}
	items = append(items, cur.String())
	return items, nil
}

func parseScalar(raw string, lineNum int) (string, *ParseError) {
	v := strings.TrimSpace(raw)
	if v == "" || v == "~" || v == "null" || v == "Null" || v == "NULL" {
		return "", nil
	}
	if v[0] == '"' || v[0] == '\'' {
		quote := v[0]
		if len(v) < 2 || v[len(v)-1] != quote {
			return "", &ParseError{Code: ErrFrontmatterInvalid, Message: "unterminated quoted string", Line: lineNum}
		}
		inner := v[1 : len(v)-1]
		if quote == '\'' {
			return strings.ReplaceAll(inner, "''", "'"), nil
		}
		var b strings.Builder
		for i := 0; i < len(inner); i++ {
			if inner[i] != '\\' {
				b.WriteByte(inner[i])
				continue
			}
			if i+1 >= len(inner) {
				return "", &ParseError{Code: ErrFrontmatterInvalid, Message: "dangling escape in quoted string", Line: lineNum}
			}
			i++
			switch inner[i] {
			case 'n':
				b.WriteByte('\n')
			case 't':
				b.WriteByte('\t')
			case '"', '\\', '/':
				b.WriteByte(inner[i])
			default:
				return "", &ParseError{Code: ErrFrontmatterInvalid, Message: "unsupported escape sequence in quoted string", Line: lineNum}
			}
		}
		return b.String(), nil
	}
	switch v[0] {
	case '[', '{', '&', '*', '!', '|', '>':
		return "", &ParseError{Code: ErrFrontmatterInvalid, Message: "unexpected YAML indicator for scalar value", Line: lineNum}
	}
	return v, nil
}

func validateFrontmatter(doc *SpecDoc) *ParseError {
	if strings.TrimSpace(doc.ID) == "" {
		return &ParseError{Code: ErrIDMissing, Message: "frontmatter id is required"}
	}
	if _, ok := ParseFeatureID(doc.ID); !ok {
		return &ParseError{Code: ErrIDInvalid, Message: fmt.Sprintf("invalid feature id %q", doc.ID)}
	}
	if strings.TrimSpace(doc.Title) == "" {
		return &ParseError{Code: ErrTitleMissing, Message: "frontmatter title is required"}
	}
	if !ValidStatus(string(doc.Status)) {
		return &ParseError{Code: ErrStatusInvalid, Message: fmt.Sprintf("invalid status %q", doc.Status)}
	}
	if doc.PartOf != "" {
		if _, ok := ParseFeatureID(doc.PartOf); !ok || doc.PartOf == doc.ID {
			return &ParseError{Code: ErrLinkInvalid, Message: fmt.Sprintf("invalid part_of link %q", doc.PartOf)}
		}
	}
	needs, err := validateLinkList(doc.ID, doc.Needs, "needs")
	if err != nil {
		return err
	}
	doc.Needs = needs

	replaces, err := validateLinkList(doc.ID, doc.Replaces, "replaces")
	if err != nil {
		return err
	}
	doc.Replaces = replaces
	return nil
}

func validateLinkList(selfID string, items []string, field string) ([]string, *ParseError) {
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, raw := range items {
		id := strings.TrimSpace(raw)
		if _, ok := ParseFeatureID(id); !ok || id == selfID {
			return nil, &ParseError{Code: ErrLinkInvalid, Message: fmt.Sprintf("invalid %s link %q", field, raw)}
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

type rawSection struct {
	heading   string
	startLine int
	lines     []string
}

func parseBody(lines []string, startLine int, doc *SpecDoc) *ParseError {
	preambleLines := []string{}
	sections := []rawSection{}
	var current *rawSection
	fenceChar := byte(0)
	fenceLen := 0

	for idx, line := range lines {
		trimmed := strings.TrimSpace(line)
		if fenceChar == 0 {
			if fc, fl := openingFence(trimmed); fl >= 3 {
				fenceChar = fc
				fenceLen = fl
			} else if m := h2HeadingRegex.FindStringSubmatch(line); m != nil {
				sections = append(sections, rawSection{
					heading:   strings.TrimSpace(m[1]),
					startLine: startLine + idx,
					lines:     []string{},
				})
				current = &sections[len(sections)-1]
				continue
			}
		} else if isClosingFence(trimmed, fenceChar, fenceLen) {
			fenceChar = 0
			fenceLen = 0
		}

		if current == nil {
			preambleLines = append(preambleLines, line)
		} else {
			current.lines = append(current.lines, line)
		}
	}

	doc.Preamble = strings.TrimSpace(strings.Join(preambleLines, "\n"))

	for _, sec := range sections {
		switch strings.ToLower(sec.heading) {
		case "why":
			doc.Why = strings.TrimSpace(strings.Join(sec.lines, "\n"))
		case "requirements":
			reqs, err := parseRequirements(sec.lines, sec.startLine+1)
			if err != nil {
				return err
			}
			doc.Requirements = reqs
		case "not in this feature":
			doc.NotInFeature = strings.TrimSpace(strings.Join(sec.lines, "\n"))
		default:
			doc.ExtraSections = append(doc.ExtraSections, Section{
				Heading: sec.heading,
				Body:    strings.TrimSpace(strings.Join(sec.lines, "\n")),
			})
		}
	}
	return nil
}

func openingFence(trimmed string) (byte, int) {
	if len(trimmed) < 3 {
		return 0, 0
	}
	ch := trimmed[0]
	if ch != '`' && ch != '~' {
		return 0, 0
	}
	n := 0
	for n < len(trimmed) && trimmed[n] == ch {
		n++
	}
	if n < 3 {
		return 0, 0
	}
	return ch, n
}

func isClosingFence(trimmed string, ch byte, minLen int) bool {
	if len(trimmed) < minLen {
		return false
	}
	for i := 0; i < len(trimmed); i++ {
		if trimmed[i] != ch {
			return false
		}
	}
	return true
}

func parseRequirements(lines []string, startLine int) ([]Requirement, *ParseError) {
	reqs := []Requirement{}
	seen := make(map[string]struct{})

	for idx, line := range lines {
		lineNum := startLine + idx
		if strings.TrimSpace(line) == "" {
			continue
		}
		if (strings.HasPrefix(line, " ") || strings.HasPrefix(line, "\t")) && len(reqs) > 0 {
			reqs[len(reqs)-1].Text += "\n" + strings.TrimSpace(line)
			continue
		}
		m := bulletRegex.FindStringSubmatch(line)
		if m == nil {
			return nil, &ParseError{Code: ErrRequirementIDInvalid, Message: "requirement entry must be a bullet starting with '- R-n '", Line: lineNum}
		}
		body := strings.TrimSpace(m[1])
		token, rest, hasRest := splitFirstToken(body)
		if _, ok := ParseRequirementID(token); !ok {
			return nil, &ParseError{Code: ErrRequirementIDInvalid, Message: fmt.Sprintf("invalid requirement id %q", token), Line: lineNum}
		}
		if !hasRest || strings.TrimSpace(rest) == "" {
			return nil, &ParseError{Code: ErrRequirementTextEmpty, Message: fmt.Sprintf("requirement %s has empty text", token), Line: lineNum}
		}
		if _, dup := seen[token]; dup {
			return nil, &ParseError{Code: ErrRequirementDuplicate, Message: fmt.Sprintf("duplicate requirement id %s", token), Line: lineNum}
		}
		seen[token] = struct{}{}
		reqs = append(reqs, Requirement{ID: token, Text: strings.TrimSpace(rest)})
	}

	return reqs, nil
}

func splitFirstToken(s string) (string, string, bool) {
	for i := 0; i < len(s); i++ {
		if s[i] == ' ' || s[i] == '\t' {
			return s[:i], strings.TrimSpace(s[i+1:]), true
		}
	}
	return s, "", false
}

// Format handles Format.
func Format(doc *SpecDoc) string {
	var b strings.Builder
	b.WriteString("---\n")
	b.WriteString("id: " + formatScalar(doc.ID) + "\n")
	b.WriteString("title: " + formatScalar(doc.Title) + "\n")
	b.WriteString("status: " + formatScalar(string(doc.Status)) + "\n")
	if doc.Owner != "" {
		b.WriteString("owner: " + formatScalar(doc.Owner) + "\n")
	}
	if doc.PartOf != "" {
		b.WriteString("part_of: " + formatScalar(doc.PartOf) + "\n")
	}
	if len(doc.Needs) > 0 {
		b.WriteString("needs: [" + strings.Join(doc.Needs, ", ") + "]\n")
	}
	if len(doc.Replaces) > 0 {
		b.WriteString("replaces: [" + strings.Join(doc.Replaces, ", ") + "]\n")
	}
	b.WriteString("---\n")

	sections := []string{}
	if strings.TrimSpace(doc.Preamble) != "" {
		sections = append(sections, strings.TrimSpace(doc.Preamble))
	}
	if strings.TrimSpace(doc.Why) != "" {
		sections = append(sections, "## Why\n\n"+strings.TrimSpace(doc.Why))
	}
	if len(doc.Requirements) > 0 {
		var rb strings.Builder
		rb.WriteString("## Requirements\n\n")
		for idx, req := range doc.Requirements {
			if idx > 0 {
				rb.WriteString("\n")
			}
			reqLines := strings.Split(strings.TrimSpace(req.Text), "\n")
			rb.WriteString("- " + req.ID + " " + reqLines[0])
			for _, cont := range reqLines[1:] {
				rb.WriteString("\n  " + cont)
			}
		}
		sections = append(sections, rb.String())
	}
	if strings.TrimSpace(doc.NotInFeature) != "" {
		sections = append(sections, "## Not in this feature\n\n"+strings.TrimSpace(doc.NotInFeature))
	}
	for _, sec := range doc.ExtraSections {
		body := strings.TrimSpace(sec.Body)
		if body == "" {
			sections = append(sections, "## "+strings.TrimSpace(sec.Heading))
		} else {
			sections = append(sections, "## "+strings.TrimSpace(sec.Heading)+"\n\n"+body)
		}
	}

	if len(sections) > 0 {
		b.WriteString("\n")
		b.WriteString(strings.Join(sections, "\n\n"))
		b.WriteString("\n")
	}
	return b.String()
}

func formatScalar(value string) string {
	if value == "" {
		return `""`
	}
	needsQuote := value != strings.TrimSpace(value) ||
		strings.Contains(value, ": ") ||
		strings.HasSuffix(value, ":") ||
		strings.Contains(value, " #") ||
		strings.ContainsAny(value, "\"'\n\t") ||
		strings.HasPrefix(value, "#") ||
		strings.HasPrefix(value, "[") ||
		strings.HasPrefix(value, "{") ||
		strings.HasPrefix(value, "&") ||
		strings.HasPrefix(value, "*") ||
		strings.HasPrefix(value, "!") ||
		strings.HasPrefix(value, "|") ||
		strings.HasPrefix(value, ">") ||
		value == "~" || value == "null" || value == "Null" || value == "NULL"
	if !needsQuote {
		return value
	}
	replacer := strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`, "\t", `\t`)
	return `"` + replacer.Replace(value) + `"`
}
