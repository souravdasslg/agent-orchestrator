// Fork addition (Crew). A project's crew: named agents with their own
// instructions who know each other. Each member runs as its own session, and
// the roster goes into every member's prompt.
package domain

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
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

// Limits on a crew, so a roster stays small enough to sit in every member's
// prompt.
const (
	MaxCrewMembers           = 24
	MaxCrewNameLength        = 40
	MaxCrewDescriptionLength = 200
	MaxCrewInstructions      = 20000
	MaxCrewHints             = 12
	MaxCrewHintLength        = 80
	MaxCrewModelLength       = 100
	MaxCrewSourceLength      = 300
)

// ErrInvalidCrew is a crew that can't be saved. The reason after it is a
// sentence the app shows as it is.
var ErrInvalidCrew = errors.New("invalid crew")

// CrewMember is one agent on a project's crew. Its place in the crew's list is
// its order on screen and in the roster.
type CrewMember struct {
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
	// Harness and Model pick the member's agent; empty means the project's own
	// worker agent.
	Harness string
	Model   string
	// ImportedFrom names the agent file a member came from, such as
	// ".claude/agents/qa.md".
	ImportedFrom string
}

var crewMemberIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// ValidateCrew checks a whole crew before it is saved.
func ValidateCrew(crew []CrewMember) error {
	if len(crew) == 0 {
		return fmt.Errorf("%w: A crew needs its Captain", ErrInvalidCrew)
	}
	if len(crew) > MaxCrewMembers {
		return fmt.Errorf("%w: A crew has at most %d members", ErrInvalidCrew, MaxCrewMembers)
	}
	captains := 0
	ids := make(map[string]bool, len(crew))
	names := make(map[string]bool, len(crew))
	for _, member := range crew {
		if err := member.validate(); err != nil {
			return err
		}
		if ids[member.ID] {
			return fmt.Errorf("%w: Two members have the id %q", ErrInvalidCrew, member.ID)
		}
		ids[member.ID] = true
		name := strings.ToLower(member.Name)
		if names[name] {
			return fmt.Errorf("%w: Two members are called %q", ErrInvalidCrew, member.Name)
		}
		names[name] = true
		if member.Role == CrewRoleCaptain {
			captains++
		}
	}
	if captains != 1 {
		return fmt.Errorf("%w: A crew has exactly one Captain, not %d", ErrInvalidCrew, captains)
	}
	return nil
}

func (m CrewMember) validate() error {
	if !crewMemberIDPattern.MatchString(m.ID) {
		return fmt.Errorf("%w: Member id %q must be lowercase letters, digits and dashes", ErrInvalidCrew, m.ID)
	}
	if strings.TrimSpace(m.Name) == "" || m.Name != strings.TrimSpace(m.Name) || !utf8.ValidString(m.Name) || utf8.RuneCountInString(m.Name) > MaxCrewNameLength {
		return fmt.Errorf("%w: Member %q needs a name of 1 to %d characters without surrounding spaces", ErrInvalidCrew, m.ID, MaxCrewNameLength)
	}
	// Each of these is one line of the roster in every member's prompt.
	if multiline(m.Name) || multiline(m.Description) || slices.ContainsFunc(m.CallWhen, multiline) || multiline(m.Model) {
		return fmt.Errorf("%w: Member %q's name, description, hints and model must each be one line", ErrInvalidCrew, m.ID)
	}
	if m.Role != CrewRoleCaptain && m.Role != CrewRoleMember {
		return fmt.Errorf("%w: Member %q has an unknown role %q", ErrInvalidCrew, m.ID, m.Role)
	}
	if m.Access != CrewAccessWrites && m.Access != CrewAccessReads {
		return fmt.Errorf("%w: Member %q has an unknown access %q", ErrInvalidCrew, m.ID, m.Access)
	}
	if ValidateBotColor(m.Look) != nil {
		return fmt.Errorf("%w: Member %q has an unusable look %q", ErrInvalidCrew, m.ID, m.Look)
	}
	if utf8.RuneCountInString(m.Description) > MaxCrewDescriptionLength {
		return fmt.Errorf("%w: Member %q's description is over %d characters", ErrInvalidCrew, m.ID, MaxCrewDescriptionLength)
	}
	if utf8.RuneCountInString(m.Instructions) > MaxCrewInstructions {
		return fmt.Errorf("%w: Member %q's instructions are over %d characters", ErrInvalidCrew, m.ID, MaxCrewInstructions)
	}
	if len(m.CallWhen) > MaxCrewHints {
		return fmt.Errorf("%w: Member %q has more than %d hints", ErrInvalidCrew, m.ID, MaxCrewHints)
	}
	for _, hint := range m.CallWhen {
		if strings.TrimSpace(hint) == "" || utf8.RuneCountInString(hint) > MaxCrewHintLength {
			return fmt.Errorf("%w: Member %q's hints must be 1 to %d characters", ErrInvalidCrew, m.ID, MaxCrewHintLength)
		}
	}
	if m.Harness != "" && !AgentHarness(m.Harness).IsKnown() {
		return fmt.Errorf("%w: Member %q has an unknown agent %q", ErrInvalidCrew, m.ID, m.Harness)
	}
	if utf8.RuneCountInString(m.Model) > MaxCrewModelLength {
		return fmt.Errorf("%w: Member %q has an unusable model", ErrInvalidCrew, m.ID)
	}
	if utf8.RuneCountInString(m.ImportedFrom) > MaxCrewSourceLength {
		return fmt.Errorf("%w: Member %q's source file path is over %d characters", ErrInvalidCrew, m.ID, MaxCrewSourceLength)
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
// Builder, QA and Reviewer. Each call returns a fresh copy.
func DefaultCrew() []CrewMember {
	var crew []CrewMember
	if err := json.Unmarshal(crewDefaultsJSON, &crew); err != nil {
		panic(fmt.Sprintf("crew_defaults.json: %v", err))
	}
	return crew
}
