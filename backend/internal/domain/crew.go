// Fork addition (Crew). A project's crew: named agents with their own
// instructions who know each other. Each member runs as its own session, and
// the roster goes into every member's prompt.
package domain

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// CrewRole says whether a member leads the crew's jobs.
type CrewRole string

const (
	// CrewRoleCaptain plans every job and asks the user for a yes.
	CrewRoleCaptain CrewRole = "captain"
	// CrewRoleMember is called in by the Captain or by its hints.
	CrewRoleMember CrewRole = "member"
)

// CrewAccess says whether a member changes files.
type CrewAccess string

const (
	// CrewAccessWrites members edit files and run tests, one at a time.
	CrewAccessWrites CrewAccess = "writes"
	// CrewAccessReads members read and talk at any time.
	CrewAccessReads CrewAccess = "reads"
)

// CrewCaptainID is the Captain's id on every crew. The Captain can be renamed
// but never removed, so its id never changes.
const CrewCaptainID = "captain"

// CrewPMID is the product manager's id on every crew that has one.
const CrewPMID = "pm"

// Limits on a crew, so a roster stays small enough to sit in every member's
// prompt. The API's field limits and its body cap follow these.
const (
	MaxCrewMembers           = 24
	MaxCrewIDLength          = 64
	MaxCrewNameLength        = 40
	MaxCrewDescriptionLength = 200
	MaxCrewInstructions      = 20000
	MaxCrewHints             = 12
	MaxCrewHintLength        = 80
	MaxCrewModelLength       = 256
	MaxCrewEffortLength      = 64
	MaxCrewSourceLength      = 300
)

// CrewError is a crew that can't be saved. Reason is a sentence the app shows
// as it is.
type CrewError struct {
	Reason string
}

func (e *CrewError) Error() string {
	return "invalid crew: " + e.Reason
}

func invalidCrew(format string, args ...any) error {
	return &CrewError{Reason: fmt.Sprintf(format, args...)}
}

// CrewMember is one agent on a project's crew. Its place in the crew's list is
// its order on screen and in the roster.
type CrewMember struct {
	// ID is kept across renames; a new member gets one from its name
	// (NormalizeCrew).
	ID   string
	Role CrewRole
	Name string
	// Look is "<colour>.<character>", the same token bots use; the app owns
	// the palette, so only its shape is checked here.
	Look string
	// Description is one line on what the member does; every member reads it
	// to know whom to ask.
	Description string
	// Instructions go into the member's own prompt.
	Instructions string
	// CallWhen holds hints that bring the member into a job, such as "figma.com".
	CallWhen []string
	Access   CrewAccess
	// Harness, Model and Effort pick the member's agent; empty means the project's own worker agent.
	Harness AgentHarness
	Model   string
	Effort  string
	// ImportedFrom names the agent file a member came from, such as
	// ".claude/agents/qa.md".
	ImportedFrom string
}

var crewMemberIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// SameCrewName reports whether two names (or a name and an id) would read as
// the same member: case doesn't count.
func SameCrewName(a, b string) bool {
	return strings.EqualFold(a, b)
}

// NormalizeCrew tidies a crew before it is checked and saved: text and hints
// are trimmed, blank hints dropped, and a new member (no id yet) gets an id
// made from its name.
func NormalizeCrew(crew []CrewMember) []CrewMember {
	out := make([]CrewMember, len(crew))
	for i, member := range crew {
		member.Name = strings.TrimSpace(member.Name)
		member.Description = strings.TrimSpace(member.Description)
		member.Instructions = strings.TrimSpace(member.Instructions)
		member.Model = strings.TrimSpace(member.Model)
		member.Effort = strings.TrimSpace(member.Effort)
		hints := make([]string, 0, len(member.CallWhen))
		for _, hint := range member.CallWhen {
			if hint = strings.TrimSpace(hint); hint != "" {
				hints = append(hints, hint)
			}
		}
		member.CallWhen = hints
		out[i] = member
	}
	for i := range out {
		if out[i].ID == "" {
			out[i].ID = freeCrewID(out[i].Name, out, i)
		}
	}
	return out
}

// freeCrewID makes an id for crew[self] from its name that no other member
// uses as an id or a name: "Docs writer" is docs-writer, then docs-writer-2.
func freeCrewID(name string, crew []CrewMember, self int) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(name) {
		if r < utf8.RuneSelf && (r >= 'a' && r <= 'z' || r >= '0' && r <= '9') {
			if dash && b.Len() > 0 {
				b.WriteByte('-')
			}
			b.WriteRune(r)
			dash = false
		} else {
			dash = true
		}
	}
	base := b.String()
	if base == "" {
		base = "member"
	}
	base = strings.TrimRight(base[:min(len(base), MaxCrewIDLength-4)], "-")
	return freeCrewLabel(base, "-", crew, self)
}

// FreeCrewName is name, or name with the first free number after it, so that
// it is neither another member's name nor another member's id.
func FreeCrewName(name string, crew []CrewMember) string {
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > MaxCrewNameLength-4 {
		name = strings.TrimSpace(string([]rune(name)[:MaxCrewNameLength-4]))
	}
	return freeCrewLabel(name, " ", crew, -1)
}

// freeCrewLabel is base, or base with the first free number after it, so that
// no member but crew[self] has it as an id or a name.
func freeCrewLabel(base, separator string, crew []CrewMember, self int) string {
	taken := func(label string) bool {
		for i, member := range crew {
			if i != self && (SameCrewName(member.ID, label) || SameCrewName(member.Name, label)) {
				return true
			}
		}
		return false
	}
	label := base
	for n := 2; taken(label); n++ {
		label = base + separator + strconv.Itoa(n)
	}
	return label
}

// ValidateCrew checks a whole crew before it is saved; what it refuses is a
// *CrewError.
func ValidateCrew(crew []CrewMember) error {
	if len(crew) > MaxCrewMembers {
		return invalidCrew("A crew has at most %d members", MaxCrewMembers)
	}
	captains := 0
	for i, member := range crew {
		if err := member.validate(); err != nil {
			return err
		}
		for j, other := range crew {
			switch {
			case j < i && other.ID == member.ID:
				return invalidCrew("Two members have the id %q", member.ID)
			case j < i && SameCrewName(other.Name, member.Name):
				return invalidCrew("Two members are called %q", member.Name)
			// A start names a member by id or by name, so each must find one member.
			case j != i && SameCrewName(other.ID, member.Name):
				return invalidCrew("The name %q is taken: it is another member's id", member.Name)
			}
		}
		if member.Role == CrewRoleCaptain {
			captains++
		}
	}
	if captains != 1 {
		return invalidCrew("A crew has exactly one Captain, not %d", captains)
	}
	return nil
}

func (m CrewMember) validate() error {
	if !crewMemberIDPattern.MatchString(m.ID) {
		return invalidCrew("Member id %q must be lowercase letters, digits and dashes", m.ID)
	}
	if m.Name == "" || m.Name != strings.TrimSpace(m.Name) || utf8.RuneCountInString(m.Name) > MaxCrewNameLength {
		return invalidCrew("Member %q needs a name of 1 to %d characters without surrounding spaces", m.ID, MaxCrewNameLength)
	}
	// Members read who wrote a room message from "[Crew room · … · from Name]", where the user and AO have their own names.
	if strings.Contains(m.Name, "]") || slices.ContainsFunc([]string{"User", "System", "Crew"}, func(reserved string) bool { return SameCrewName(m.Name, reserved) }) {
		return invalidCrew("Member %q can't be called %q: the names User, System and Crew are taken, and a name can't contain ]", m.ID, m.Name)
	}
	// Each of these is one line of the roster in every member's prompt.
	if multiline(m.Name) || multiline(m.Description) || slices.ContainsFunc(m.CallWhen, multiline) || multiline(m.Model) || multiline(m.Effort) {
		return invalidCrew("Member %q's name, description, hints, model and effort must each be one line", m.ID)
	}
	switch m.Role {
	case CrewRoleCaptain:
		// The Captain plans and talks, and is in every job.
		if m.ID != CrewCaptainID {
			return invalidCrew("The Captain keeps the id %q", CrewCaptainID)
		}
		if m.Access != CrewAccessReads {
			return invalidCrew("The Captain reads and talks; it doesn't change files")
		}
		if len(m.CallWhen) > 0 {
			return invalidCrew("The Captain is in every job, so it has no hints")
		}
	case CrewRoleMember:
	default:
		return invalidCrew("Member %q has an unknown role %q", m.ID, m.Role)
	}
	if m.Access != CrewAccessWrites && m.Access != CrewAccessReads {
		return invalidCrew("Member %q has an unknown access %q", m.ID, m.Access)
	}
	if ValidateBotColor(m.Look) != nil {
		return invalidCrew("Member %q has an unusable look %q", m.ID, m.Look)
	}
	if utf8.RuneCountInString(m.Description) > MaxCrewDescriptionLength {
		return invalidCrew("Member %q's description is over %d characters", m.ID, MaxCrewDescriptionLength)
	}
	if utf8.RuneCountInString(m.Instructions) > MaxCrewInstructions {
		return invalidCrew("Member %q's instructions are over %d characters", m.ID, MaxCrewInstructions)
	}
	if len(m.CallWhen) > MaxCrewHints {
		return invalidCrew("Member %q has more than %d hints", m.ID, MaxCrewHints)
	}
	for _, hint := range m.CallWhen {
		if strings.TrimSpace(hint) == "" || utf8.RuneCountInString(hint) > MaxCrewHintLength {
			return invalidCrew("Member %q's hints must be 1 to %d characters", m.ID, MaxCrewHintLength)
		}
	}
	if m.Harness != "" && !m.Harness.IsKnown() {
		return invalidCrew("Member %q has an unknown agent %q", m.ID, m.Harness)
	}
	if utf8.RuneCountInString(m.Model) > MaxCrewModelLength {
		return invalidCrew("Member %q's model is over %d characters", m.ID, MaxCrewModelLength)
	}
	if utf8.RuneCountInString(m.Effort) > MaxCrewEffortLength {
		return invalidCrew("Member %q's effort is over %d characters", m.ID, MaxCrewEffortLength)
	}
	if utf8.RuneCountInString(m.ImportedFrom) > MaxCrewSourceLength {
		return invalidCrew("Member %q's source file path is over %d characters", m.ID, MaxCrewSourceLength)
	}
	return nil
}

func multiline(text string) bool {
	return strings.ContainsAny(text, "\r\n")
}

// CrewMemberByID finds a member in a crew.
func CrewMemberByID(crew []CrewMember, id string) (CrewMember, bool) {
	index := slices.IndexFunc(crew, func(member CrewMember) bool { return member.ID == id })
	if index < 0 {
		return CrewMember{}, false
	}
	return crew[index], true
}

// FindCrewMember finds a member by its id or its name, case aside.
// ValidateCrew keeps names and other members' ids apart, so a reference finds
// at most one member.
func FindCrewMember(crew []CrewMember, ref string) (CrewMember, bool) {
	ref = strings.TrimSpace(ref)
	index := slices.IndexFunc(crew, func(member CrewMember) bool {
		return SameCrewName(member.ID, ref) || SameCrewName(member.Name, ref)
	})
	if index < 0 {
		return CrewMember{}, false
	}
	return crew[index], true
}

// CrewOrDefaults is the crew a project works with: what it saved, or the
// defaults while it has never saved one.
func CrewOrDefaults(stored []CrewMember) []CrewMember {
	if len(stored) > 0 {
		return stored
	}
	return DefaultCrew()
}

//go:embed crew_defaults.json
var crewDefaultsJSON []byte

// DefaultCrew is the crew every project starts with: Captain, Designer,
// Builder, QA, Reviewer and PM. Each call returns a fresh copy. The app's
// browser preview starts from the same file.
func DefaultCrew() []CrewMember {
	decoder := json.NewDecoder(bytes.NewReader(crewDefaultsJSON))
	// A misspelt key would otherwise drop its field without a word.
	decoder.DisallowUnknownFields()
	var crew []CrewMember
	if err := decoder.Decode(&crew); err != nil {
		panic(fmt.Sprintf("crew_defaults.json: %v", err))
	}
	return crew
}
