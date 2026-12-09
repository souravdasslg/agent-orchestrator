// Fork addition (Crew): tests pinning domain.CrewCallsFor against
// frontend/src/renderer/lib/crew/crew-match.ts rules.
package domain

import "testing"

func TestCrewCallsFor(t *testing.T) {
	crew := DefaultCrew()

	// Figma URL brings in Designer (figma.com), "add" brings in Builder, "tests" inflects "test" for QA.
	calls := CrewCallsFor("Match https://www.figma.com/design/abc/Home and add tests for login", crew)
	if len(calls) != 3 {
		t.Fatalf("got %d calls, want 3: %+v", len(calls), calls)
	}
	if calls[0].Member.ID != "designer" || calls[0].Hint != "figma.com" || calls[0].Link == nil || calls[0].Link.Kind != CrewLinkFigma {
		t.Fatalf("calls[0] = %+v", calls[0])
	}
	if calls[1].Member.ID != "builder" || calls[1].Hint != "add" {
		t.Fatalf("calls[1] = %+v", calls[1])
	}
	if calls[2].Member.ID != "qa" || calls[2].Hint != "test" {
		t.Fatalf("calls[2] = %+v", calls[2])
	}

	// Inflections: "fixed" -> "fix", "adding" -> "add", "reviewed" -> "review";
	// whole-word boundary: "contested" must NOT match "test".
	inflected := CrewCallsFor("We fixed the bug while adding a reviewed screen", crew)
	ids := make([]string, 0, len(inflected))
	for _, c := range inflected {
		ids = append(ids, c.Member.ID)
	}
	want := []string{"designer", "builder", "reviewer"}
	if len(ids) != len(want) {
		t.Fatalf("inflected ids = %v, want %v", ids, want)
	}
	for i := range want {
		if ids[i] != want[i] {
			t.Fatalf("inflected ids = %v, want %v", ids, want)
		}
	}

	if none := CrewCallsFor("This was contested yesterday", crew); len(none) != 0 {
		t.Fatalf("expected no match for 'contested', got %+v", none)
	}
}
