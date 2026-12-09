// Fork addition (Crew): domain validation tests for crew rules, pinned context, and memory notes.
package domain

import (
	"errors"
	"strings"
	"testing"
)

func TestNormalizeAndValidateCrewProfile(t *testing.T) {
	p, err := NormalizeAndValidateCrewProfile(CrewProfile{
		Instructions: "  Answer in British English.  ",
		Context: []CrewContextItem{
			{Kind: CrewContextFile, Title: "Architecture", Target: "docs/architecture.md", Note: "start here"},
			{Kind: CrewContextLink, Title: "Designs", Target: "https://www.figma.com/design/ABC/editor", Note: "tokens"},
			{Kind: CrewContextLink, Title: "Bugs", Target: "https://github.com/acme/repo/issues"},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Instructions != "Answer in British English." {
		t.Fatalf("instructions = %q", p.Instructions)
	}
	if len(p.Context) != 3 {
		t.Fatalf("context len = %d", len(p.Context))
	}
	if p.Context[0].ID == "" || p.Context[1].ID == "" || p.Context[0].ID == p.Context[1].ID {
		t.Fatalf("expected unique generated IDs: %+v", p.Context)
	}
	if p.Context[1].LinkKind != CrewLinkFigma {
		t.Fatalf("figma link kind = %q", p.Context[1].LinkKind)
	}
	if p.Context[2].LinkKind != CrewLinkGitHub {
		t.Fatalf("github link kind = %q", p.Context[2].LinkKind)
	}

	cases := []struct {
		name string
		prof CrewProfile
	}{
		{"instructions too long", CrewProfile{Instructions: strings.Repeat("a", MaxCrewProfileInstructions+1)}},
		{"too many context items", CrewProfile{Context: make([]CrewContextItem, MaxCrewContextItems+1)}},
		{"file path traversal", CrewProfile{Context: []CrewContextItem{{Kind: CrewContextFile, Title: "Escape", Target: "../secret.md"}}}},
		{"file absolute path", CrewProfile{Context: []CrewContextItem{{Kind: CrewContextFile, Title: "Abs", Target: "/etc/passwd"}}}},
		{"link non-http", CrewProfile{Context: []CrewContextItem{{Kind: CrewContextLink, Title: "JS", Target: "javascript:alert(1)"}}}},
		{"title too long", CrewProfile{Context: []CrewContextItem{{Kind: CrewContextFile, Title: strings.Repeat("t", MaxCrewContextTitleLength+1), Target: "a.md"}}}},
		{"note too long", CrewProfile{Context: []CrewContextItem{{Kind: CrewContextFile, Title: "Doc", Target: "a.md", Note: strings.Repeat("n", MaxCrewContextNoteLength+1)}}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := NormalizeAndValidateCrewProfile(tc.prof)
			var crewErr *CrewError
			if !errors.As(err, &crewErr) {
				t.Fatalf("expected *CrewError, got %v", err)
			}
		})
	}
}

func TestValidateCrewMemoryNote(t *testing.T) {
	got, err := ValidateCrewMemoryText("  Use --runInBand on CI  ")
	if err != nil || got != "Use --runInBand on CI" {
		t.Fatalf("got %q, err %v", got, err)
	}
	for _, bad := range []string{"", "   ", strings.Repeat("x", MaxCrewMemoryTextLength+1)} {
		var crewErr *CrewError
		if _, err := ValidateCrewMemoryText(bad); !errors.As(err, &crewErr) {
			t.Fatalf("expected *CrewError for len=%d, got %v", len(bad), err)
		}
	}
	if err := ValidateCrewMemorySource(CrewMemorySourceUser); err != nil {
		t.Fatalf("user source rejected: %v", err)
	}
	if err := ValidateCrewMemorySource(CrewMemorySourcePM); err != nil {
		t.Fatalf("pm source rejected: %v", err)
	}
	var crewErr *CrewError
	if err := ValidateCrewMemorySource("builder"); !errors.As(err, &crewErr) {
		t.Fatalf("expected *CrewError for invalid source, got %v", err)
	}
}
