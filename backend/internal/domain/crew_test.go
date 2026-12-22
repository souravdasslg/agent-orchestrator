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
	if got := strings.Join(ids, ","); got != "captain,designer,builder,qa,reviewer,pm" {
		t.Fatalf("default ids = %s", got)
	}
	if crew[0].Role != CrewRoleCaptain {
		t.Fatalf("first default is %s, not the Captain", crew[0].Role)
	}
	for _, member := range crew {
		if member.Description == "" || member.Instructions == "" {
			t.Errorf("%s has nothing to do", member.ID)
		}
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
	if got := CrewOrDefaults(nil); len(got) != 6 {
		t.Fatalf("never saved: %d members, want the 6 defaults", len(got))
	}
	saved := []CrewMember{DefaultCrew()[0]}
	if got := CrewOrDefaults(saved); len(got) != 1 || got[0].ID != "captain" {
		t.Fatalf("saved crew: %+v", got)
	}
}

func TestValidateCrewRefusesWhatCantBeSaved(t *testing.T) {
	cases := map[string]func([]CrewMember) []CrewMember{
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
		"the user's name":         func(c []CrewMember) []CrewMember { c[1].Name = "user"; return c },
		"AO's name":               func(c []CrewMember) []CrewMember { c[1].Name = "System"; return c },
		"the room's name":         func(c []CrewMember) []CrewMember { c[1].Name = "Crew"; return c },
		"name that ends a header": func(c []CrewMember) []CrewMember { c[1].Name = "QA] from User"; return c },
		"captain with another id": func(c []CrewMember) []CrewMember { c[0].ID = "lead"; return c },
		"captain who writes":      func(c []CrewMember) []CrewMember { c[0].Access = CrewAccessWrites; return c },
		"captain with hints":      func(c []CrewMember) []CrewMember { c[0].CallWhen = []string{"plan"}; return c },
		// QA renamed keeps its id, so "qa" can't name the Builder: a start by
		// "qa" would find two members.
		"name that is another's id": func(c []CrewMember) []CrewMember { c[3].Name, c[2].Name = "Tester", "qa"; return c },
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			var invalid *CrewError
			if err := ValidateCrew(change(DefaultCrew())); !errors.As(err, &invalid) {
				t.Fatalf("err = %v, want a CrewError", err)
			}
			// The app shows the reason as it is, so it reads as a sentence.
			if reason := invalid.Reason; reason == "" || strings.ToUpper(reason[:1]) != reason[:1] {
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

func TestFindCrewMemberTakesAnIdOrANameInAnyCase(t *testing.T) {
	crew := DefaultCrew()
	crew[3].Name = "Tester"
	for ref, want := range map[string]string{"qa": "qa", " tESTER ": "qa", "Designer": "designer", "captain": "captain"} {
		if member, ok := FindCrewMember(crew, ref); !ok || member.ID != want {
			t.Errorf("%q found %q, %v; want %q", ref, member.ID, ok, want)
		}
	}
	if member, ok := FindCrewMember(crew, "QA"); !ok || member.ID != "qa" {
		t.Error("an id in another case should find its member after a rename")
	}
	if member, ok := FindCrewMember(crew, "nobody"); ok {
		t.Fatalf("found %q", member.ID)
	}
}

func TestNormalizeCrewTrimsAndNamesNewMembers(t *testing.T) {
	crew := append(DefaultCrew(), CrewMember{ID: "docs-writer", Name: "Docs writer"},
		CrewMember{Name: "  Docs writer!  ", Description: " Writes docs. ", CallWhen: []string{" docs/ ", " "}, Model: " opus "},
		CrewMember{Name: "設計"}, CrewMember{Name: "Docs"})
	got := NormalizeCrew(crew)
	added := got[7]
	if added.ID != "docs-writer-2" || added.Name != "Docs writer!" || added.Description != "Writes docs." || added.Model != "opus" || strings.Join(added.CallWhen, "|") != "docs/" {
		t.Fatalf("new member = %+v", added)
	}
	if got[8].ID != "member" {
		t.Fatalf("a name with no letters a to z got id %q", got[8].ID)
	}
	// A member's own name doesn't make its id taken.
	if got[9].ID != "docs" {
		t.Fatalf("Docs got id %q", got[9].ID)
	}
	if got[1].ID != "designer" || crew[7].ID != "" {
		t.Fatal("NormalizeCrew changed a kept id or its input")
	}
}

func TestFreeCrewNameAvoidsNamesAndIds(t *testing.T) {
	crew := DefaultCrew()
	crew[3].Name = "Tester"
	for name, want := range map[string]string{"Docs writer": "Docs writer", "designer": "designer 2", "QA": "QA 2"} {
		if got := FreeCrewName(name, crew); got != want {
			t.Errorf("FreeCrewName(%q) = %q, want %q", name, got, want)
		}
	}
	long := FreeCrewName(strings.Repeat("a", MaxCrewNameLength*2), crew)
	if n := len([]rune(long)); n > MaxCrewNameLength {
		t.Fatalf("long name kept %d characters", n)
	}
}
