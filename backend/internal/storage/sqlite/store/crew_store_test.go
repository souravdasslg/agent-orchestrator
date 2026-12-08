package store_test

import (
	"context"
	"reflect"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestCrewMembersRoundTripInOrder(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "mer")
	if got, err := s.CrewMembers(ctx, "mer"); err != nil || len(got) != 0 {
		t.Fatalf("never saved: %+v, %v; want none", got, err)
	}

	crew := domain.DefaultCrew()
	crew[2].Harness, crew[2].Model = "codex", "gpt-5.6-sol"
	crew = append(crew, domain.CrewMember{
		ID: "docs-writer", Role: domain.CrewRoleMember, Name: "Docs writer", Look: "blue.tuner",
		Description: "Keeps the docs true", Instructions: "Edit docs only.",
		Access: domain.CrewAccessWrites, ImportedFrom: ".claude/agents/docs.md",
	})
	if err := s.ReplaceCrewMembers(ctx, "mer", crew); err != nil {
		t.Fatal(err)
	}
	got, err := s.CrewMembers(ctx, "mer")
	if err != nil {
		t.Fatal(err)
	}
	// A member saved with no hints reads back with an empty list.
	crew[5].CallWhen = []string{}
	if !reflect.DeepEqual(got, crew) {
		t.Fatalf("read back:\n%+v\nwant:\n%+v", got, crew)
	}

	// The roster for one member's prompt carries only that member's instructions.
	roster, err := s.CrewRoster(ctx, "mer", "docs-writer")
	if err != nil || len(roster) != len(crew) {
		t.Fatalf("roster: %d members, %v", len(roster), err)
	}
	for index, member := range roster {
		want := crew[index]
		if member.ID != "docs-writer" {
			want.Instructions = ""
		}
		if !reflect.DeepEqual(member, want) {
			t.Fatalf("roster member %d:\n%+v\nwant:\n%+v", index, member, want)
		}
	}

	// Saving again replaces the whole crew and its order.
	smaller := []domain.CrewMember{crew[5], crew[0]}
	if err := s.ReplaceCrewMembers(ctx, "mer", smaller); err != nil {
		t.Fatal(err)
	}
	if got, err := s.CrewMembers(ctx, "mer"); err != nil || len(got) != 2 || got[0].ID != "docs-writer" || got[1].ID != "captain" {
		t.Fatalf("after replace: %+v, %v", got, err)
	}
}

func TestCrewMembersStayPerProjectAndRefuseTwinNames(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "one")
	seedProject(t, s, "two")
	if err := s.ReplaceCrewMembers(ctx, "one", domain.DefaultCrew()); err != nil {
		t.Fatal(err)
	}
	if got, err := s.CrewMembers(ctx, "two"); err != nil || len(got) != 0 {
		t.Fatalf("another project's crew leaked: %+v, %v", got, err)
	}

	// The store is the last line behind validation: names are unique per
	// project in any case, and a failed save leaves the old crew in place.
	twins := domain.DefaultCrew()
	twins[2].Name = "designer"
	if err := s.ReplaceCrewMembers(ctx, "one", twins); err == nil {
		t.Fatal("saved two members with the same name")
	}
	if got, err := s.CrewMembers(ctx, "one"); err != nil || len(got) != 5 || got[2].Name != "Builder" {
		t.Fatalf("a failed save changed the crew: %+v, %v", got, err)
	}
	if err := s.ReplaceCrewMembers(ctx, "missing", domain.DefaultCrew()); err == nil {
		t.Fatal("saved a crew for a project that does not exist")
	}
}

func TestCrewSeatRoundTrip(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "mer")
	rec, err := s.CreateSession(ctx, sampleRecord("mer"))
	if err != nil {
		t.Fatal(err)
	}
	if _, found, err := s.CrewSeat(ctx, rec.ID); err != nil || found {
		t.Fatalf("no seat: found=%v, %v", found, err)
	}
	if err := s.RecordCrewSeat(ctx, rec.ID, "designer"); err != nil {
		t.Fatal(err)
	}
	// Spawn can build a prompt twice; recording again is harmless.
	if err := s.RecordCrewSeat(ctx, rec.ID, "designer"); err != nil {
		t.Fatalf("recording again: %v", err)
	}
	member, found, err := s.CrewSeat(ctx, rec.ID)
	if err != nil || !found || member != "designer" {
		t.Fatalf("seat = %q %v, %v", member, found, err)
	}
	if err := s.RecordCrewSeat(ctx, "missing-session", "designer"); err == nil {
		t.Fatal("recorded a seat for a session that does not exist")
	}
}

func TestCrewSeatGoesWithItsSession(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	seedProject(t, s, "mer")
	// A session with no workspace yet is still a seed, which DeleteSession
	// removes; the seat must go with it.
	seed := sampleRecord("mer")
	seed.Metadata = domain.SessionMetadata{}
	rec, err := s.CreateSession(ctx, seed)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.RecordCrewSeat(ctx, rec.ID, "qa"); err != nil {
		t.Fatal(err)
	}
	if deleted, err := s.DeleteSession(ctx, rec.ID); err != nil || !deleted {
		t.Fatalf("delete seed session: %v, %v", deleted, err)
	}
	if _, found, err := s.CrewSeat(ctx, rec.ID); err != nil || found {
		t.Fatalf("seat outlived its session: found=%v, %v", found, err)
	}
}
