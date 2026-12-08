package sessionmanager

import (
	"context"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// crewTestStore adds a project's saved crew and the crew seats to the fake.
type crewTestStore struct {
	*fakeStore
	crews map[domain.ProjectID][]domain.CrewMember
	seats map[domain.SessionID][2]string
}

func newCrewTestStore(st *fakeStore) crewTestStore {
	return crewTestStore{fakeStore: st, crews: map[domain.ProjectID][]domain.CrewMember{}, seats: map[domain.SessionID][2]string{}}
}

func (s crewTestStore) CrewMembers(_ context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error) {
	return s.crews[projectID], nil
}

func (s crewTestStore) RecordCrewSeat(_ context.Context, sessionID domain.SessionID, projectID domain.ProjectID, memberID string) error {
	s.seats[sessionID] = [2]string{string(projectID), memberID}
	return nil
}

func (s crewTestStore) CrewSeat(_ context.Context, sessionID domain.SessionID) (domain.ProjectID, string, bool, error) {
	seat, ok := s.seats[sessionID]
	return domain.ProjectID(seat[0]), seat[1], ok, nil
}

func TestCrewMemberSpawnKnowsItselfAndTheDefaultCrew(t *testing.T) {
	launcher := &recordingLauncher{}
	m, st, _ := newChatManager(t, launcher)
	crew := newCrewTestStore(st)
	m.store = crew
	ctx := WithCrewMember(context.Background(), chatTestProject, "designer")
	sess, _, _, err := m.Spawn(ctx, ports.SpawnConfig{
		ProjectID: chatTestProject, Kind: domain.KindWorker, Harness: domain.HarnessCodex,
		RequestedMode: domain.SessionModeChat,
	})
	if err != nil {
		t.Fatal(err)
	}
	if seat := crew.seats[sess.ID]; seat != [2]string{"mer", "designer"} {
		t.Fatalf("seat = %v", seat)
	}
	prompt := launcher.started[0].SystemPrompt
	// The project never saved a crew, so the roster is the five defaults.
	for _, want := range []string{
		"## Your Crew", "You are Designer", "Designer (you) [writes]", "Open every design link you are given",
		"Captain [Captain, reads]", "- Builder [writes]", "- QA [writes]", "- Reviewer [reads]",
		"Call on them for: figma.com, design, screen", "isn't running yet",
	} {
		if !strings.Contains(prompt, want) {
			t.Errorf("system prompt lacks %q:\n%s", want, prompt)
		}
	}
}

func TestCrewPromptIsRebuiltFromTheSeat(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	crew.seats["mer-5"] = [2]string{"mer", "reviewer"}
	restored, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-5", "", false)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"You are Reviewer", "leave changing files to the members who write", "Reviewer (you) [reads]"} {
		if !strings.Contains(restored, want) {
			t.Errorf("restored member lacks %q:\n%s", want, restored)
		}
	}
	plain, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-6", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(plain, "Your Crew") {
		t.Fatal("an ordinary session got a crew section")
	}
}

func TestCrewPromptFollowsTheSavedCrew(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	saved := domain.DefaultCrew()
	saved = append(saved[:3], saved[4]) // QA left the crew.
	saved[0].Name = "Skipper"
	crew.crews["mer"] = saved
	crew.seats["mer-1"] = [2]string{"mer", "builder"}
	crew.seats["mer-2"] = [2]string{"mer", "qa"}

	builder, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-1", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(builder, "- Skipper [Captain, reads]") || strings.Contains(builder, "- QA") {
		t.Fatalf("roster doesn't follow the saved crew:\n%s", builder)
	}
	gone, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-2", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(gone, "Your Crew") {
		t.Fatal("a member who left the crew still got a crew section")
	}
}

func TestCrewSeatIsRecordedOnlyInTheProjectItNames(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	m.recordCrewSeat(WithCrewMember(context.Background(), "other", "designer"), "mer", "mer-1")
	m.recordCrewSeat(context.Background(), "mer", "mer-2")
	if len(crew.seats) != 0 {
		t.Fatalf("recorded seats: %v", crew.seats)
	}
}
