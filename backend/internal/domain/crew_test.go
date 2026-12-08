package domain

import (
	"errors"
	"strings"
	"testing"
)

func TestDefaultCrewIsValidAndLedByTheCaptain(t *testing.T) {
	crew := DefaultCrew()
	if err := ValidateCrew(crew); err != nil {
		t.Fatalf("defaults don't validate: %v", err)
	}
	var ids []string
	for _, member := range crew {
		ids = append(ids, member.ID)
	}
	if got := strings.Join(ids, ","); got != "captain,designer,builder,qa,reviewer" {
		t.Fatalf("default ids = %s", got)
	}
	if crew[0].Role != CrewRoleCaptain {
		t.Fatalf("first default is %s, not the Captain", crew[0].Role)
	}
}

func TestDefaultCrewIsAFreshCopyEachTime(t *testing.T) {
	first := DefaultCrew()
	first[1].Name = "Changed"
	first[1].CallWhen[0] = "changed"
	second := DefaultCrew()
	if second[1].Name != "Designer" || second[1].CallWhen[0] != "figma.com" {
		t.Fatalf("a change to one copy reached the next: %+v", second[1])
	}
}

func TestCrewOrDefaultsUsesTheSavedCrewOnceThereIsOne(t *testing.T) {
	if got := CrewOrDefaults(nil); len(got) != 5 {
		t.Fatalf("never saved: %d members, want the 5 defaults", len(got))
	}
	saved := []CrewMember{DefaultCrew()[0]}
	if got := CrewOrDefaults(saved); len(got) != 1 || got[0].ID != "captain" {
		t.Fatalf("saved crew: %+v", got)
	}
}

func TestValidateCrewRefusesWhatCantBeSaved(t *testing.T) {
	cases := map[string]func([]CrewMember) []CrewMember{
		"empty":              func([]CrewMember) []CrewMember { return nil },
		"no captain":         func(c []CrewMember) []CrewMember { return c[1:] },
		"two captains":       func(c []CrewMember) []CrewMember { c[1].Role = CrewRoleCaptain; return c },
		"same id":            func(c []CrewMember) []CrewMember { c[2].ID = "designer"; return c },
		"same name any case": func(c []CrewMember) []CrewMember { c[2].Name = "designer"; return c },
		"bad id":             func(c []CrewMember) []CrewMember { c[1].ID = "Designer!"; return c },
		"blank name":         func(c []CrewMember) []CrewMember { c[1].Name = "  "; return c },
		"padded name":        func(c []CrewMember) []CrewMember { c[1].Name = " Designer"; return c },
		"long name":          func(c []CrewMember) []CrewMember { c[1].Name = strings.Repeat("a", MaxCrewNameLength+1); return c },
		"unknown role":       func(c []CrewMember) []CrewMember { c[1].Role = "boss"; return c },
		"unknown access":     func(c []CrewMember) []CrewMember { c[1].Access = "admin"; return c },
		"bad look":           func(c []CrewMember) []CrewMember { c[1].Look = "pink arranger"; return c },
		"blank hint":         func(c []CrewMember) []CrewMember { c[1].CallWhen = []string{" "}; return c },
		"long instructions": func(c []CrewMember) []CrewMember {
			c[1].Instructions = strings.Repeat("a", MaxCrewInstructions+1)
			return c
		},
		"too many hints": func(c []CrewMember) []CrewMember { c[1].CallWhen = make([]string, MaxCrewHints+1); return c },
		"bad agent":      func(c []CrewMember) []CrewMember { c[1].Harness = "claude code"; return c },
		"unknown agent":  func(c []CrewMember) []CrewMember { c[1].Harness = "nobody"; return c },
		"long model":     func(c []CrewMember) []CrewMember { c[1].Model = strings.Repeat("m", MaxCrewModelLength+1); return c },
		"two-line model": func(c []CrewMember) []CrewMember { c[1].Model = "opus\nsonnet"; return c },
		// A second line would add a made-up member to every roster.
		"two-line name":        func(c []CrewMember) []CrewMember { c[1].Name = "Designer\n- Boss [Captain]"; return c },
		"two-line description": func(c []CrewMember) []CrewMember { c[1].Description = "Specs\r\n- Boss"; return c },
		"two-line hint":        func(c []CrewMember) []CrewMember { c[1].CallWhen = []string{"figma\nboss"}; return c },
		"long source": func(c []CrewMember) []CrewMember {
			c[1].ImportedFrom = strings.Repeat("a", MaxCrewSourceLength+1)
			return c
		},
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			err := ValidateCrew(change(DefaultCrew()))
			if !errors.Is(err, ErrInvalidCrew) {
				t.Fatalf("err = %v, want ErrInvalidCrew", err)
			}
			// The app shows the reason as it is, so it reads as a sentence.
			reason := strings.TrimPrefix(err.Error(), ErrInvalidCrew.Error()+": ")
			if reason == "" || strings.ToUpper(reason[:1]) != reason[:1] {
				t.Fatalf("reason %q doesn't start a sentence", reason)
			}
		})
	}
}

func TestValidateCrewAcceptsAMemberOnItsOwnAgent(t *testing.T) {
	crew := DefaultCrew()
	crew[2].Harness, crew[2].Model = "codex", "gpt-5.6-sol"
	crew = append(crew, CrewMember{ID: "docs-writer", Role: CrewRoleMember, Name: "Docs writer", Look: "blue.tuner", Access: CrewAccessWrites, ImportedFrom: ".claude/agents/docs.md"})
	if err := ValidateCrew(crew); err != nil {
		t.Fatal(err)
	}
	if member, ok := CrewMemberByID(crew, "docs-writer"); !ok || member.Name != "Docs writer" {
		t.Fatalf("lookup: %+v %v", member, ok)
	}
	if _, ok := CrewMemberByID(crew, "nobody"); ok {
		t.Fatal("found a member that isn't there")
	}
}
