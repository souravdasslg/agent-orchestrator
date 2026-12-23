package specrun

import (
	"regexp"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

var (
	featureLine  = regexp.MustCompile(`^[\s#*]*(F-[1-9]\d*)\b`)
	bulletStart  = regexp.MustCompile(`^(\s*)(?:[-*•]|\d+[.)])\s+`)
	openBullet   = regexp.MustCompile(`^\s*(?:[-*•]?|\d+[.)]?)\s*$`)
	ruleNumber   = regexp.MustCompile(`^(R-[1-9]\d*)[:.)]?\s+`)
	openRuleName = regexp.MustCompile(`^(?:R|R-|R-\d+[:.)]?)?\s*$`)
	markup       = strings.NewReplacer("*", "", "`", "", "\t", " ", "\r", "")
)

// shortMessage reads the message in which an agent writes the short version of a feature:
//
//	F-12
//	What it does.
//	## A step: its caption
//	- One rule in a sentence.
//
// It hands on the plain text letter by letter while the message is still being written.
type shortMessage struct {
	wants func(featureID string) bool
	// started is called at the feature line, text with every new piece of plain text: the first line
	// says what the feature does, each later line is one rule.
	started func(featureID string)
	text    func(piece string)

	featureID string
	ended     bool
	version   specs.ShortVersion
	rules     int

	line string
	sent int
	seen int
}

// feed reads the next piece of the message.
func (m *shortMessage) feed(delta string) {
	m.seen += len(delta)
	for {
		at := strings.IndexByte(delta, '\n')
		if at < 0 {
			break
		}
		m.line += delta[:at]
		m.readLine(true)
		m.line, m.sent = "", 0
		delta = delta[at+1:]
	}
	if m.line += delta; m.line != "" {
		m.readLine(false)
	}
}

// settle ends the message. whole is its full text, for agents that do not stream all of it.
func (m *shortMessage) settle(whole string) {
	if len(whole) > m.seen {
		m.feed(whole[m.seen:])
	}
	if m.line != "" {
		m.readLine(true)
		m.line, m.sent = "", 0
	}
}

func (m *shortMessage) readLine(complete bool) {
	if m.ended {
		return
	}
	line := m.line
	trimmed := strings.TrimSpace(line)
	if m.featureID == "" {
		if found := featureLine.FindStringSubmatch(line); complete && found != nil && m.wants(found[1]) {
			m.featureID = found[1]
			m.started(m.featureID)
		}
		return
	}
	switch {
	case trimmed == "" || strings.HasPrefix(trimmed, "```"):
	case strings.HasPrefix(trimmed, "#"), strings.HasPrefix(trimmed, "**"):
		if complete {
			heading := strings.TrimSpace(markup.Replace(strings.TrimLeft(trimmed, "# ")))
			m.version.Parts = append(m.version.Parts, specs.ShortPart{Heading: heading})
		}
	case !complete && openBullet.MatchString(line):
	case bulletStart.MatchString(line):
		m.readRule(line, complete)
	case len(m.version.Parts) == 0:
		m.readSummary(line, complete)
	default:
		m.ended = true
	}
}

func (m *shortMessage) readSummary(line string, complete bool) {
	before := " "
	if m.version.Summary == "" {
		before = ""
	}
	plain := strings.TrimLeft(markup.Replace(line), " ")
	m.send(before, plain)
	if complete {
		m.version.Summary += before + strings.TrimSpace(plain)
	}
}

func (m *shortMessage) readRule(line string, complete bool) {
	bullet := bulletStart.FindStringSubmatch(line)
	rest := line[len(bullet[0]):]
	if !complete && openRuleName.MatchString(rest) {
		return
	}
	number := ""
	if found := ruleNumber.FindStringSubmatch(rest); found != nil {
		number, rest = found[1], rest[len(found[0]):]
	}
	plain := strings.TrimLeft(markup.Replace(rest), " ")
	if strings.TrimSpace(plain) == "" {
		return
	}
	// An indented bullet belongs to the rule above it.
	inside := len(strings.ReplaceAll(bullet[1], "\t", "  ")) >= 2 && m.rules > 0 && number == ""
	before := "\n"
	if inside {
		before = " "
	}
	m.send(before, plain)
	if !complete {
		return
	}
	if len(m.version.Parts) == 0 {
		m.version.Parts = append(m.version.Parts, specs.ShortPart{})
	}
	part := &m.version.Parts[len(m.version.Parts)-1]
	plain = strings.TrimSpace(plain)
	if inside && len(part.Rules) > 0 {
		part.Rules[len(part.Rules)-1].Text += " " + plain
		return
	}
	m.rules++
	part.Rules = append(part.Rules, specs.ShortRule{ID: number, Text: plain})
}

func (m *shortMessage) send(before, plain string) {
	if len(plain) <= m.sent {
		return
	}
	piece := plain[m.sent:]
	if m.sent == 0 {
		piece = before + piece
	}
	m.sent = len(plain)
	m.text(piece)
}

// readShort reads a finished message, or reports that it is not about the feature.
func readShort(message, featureID string) (specs.ShortVersion, bool) {
	m := shortMessage{wants: func(id string) bool { return id == featureID }, started: func(string) {}, text: func(string) {}}
	m.settle(message)
	if m.featureID == "" || m.rules == 0 || m.version.Summary == "" {
		return specs.ShortVersion{}, false
	}
	return withoutEmptyParts(m.version), true
}

func withoutEmptyParts(v specs.ShortVersion) specs.ShortVersion {
	parts := make([]specs.ShortPart, 0, len(v.Parts))
	for _, p := range v.Parts {
		if len(p.Rules) > 0 {
			parts = append(parts, p)
		}
	}
	v.Parts = parts
	return v
}

// plainText is a short version the way the app shows it being written.
func plainText(v specs.ShortVersion) string {
	lines := []string{strings.Join(strings.Fields(v.Summary), " ")}
	for _, part := range v.Parts {
		for _, r := range part.Rules {
			lines = append(lines, strings.Join(strings.Fields(r.Text), " "))
		}
	}
	return strings.Join(lines, "\n")
}

func ruleCount(v specs.ShortVersion) int {
	n := 0
	for _, part := range v.Parts {
		n += len(part.Rules)
	}
	return n
}
