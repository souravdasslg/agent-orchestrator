package session

// Fork addition (Crew): a crew member started through this service still
// carries its seat when the spawn reaches the session manager.

import (
	"context"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
)

// neverSavedCrew is a project store whose projects have not saved a crew.
type neverSavedCrew struct{ *fakeStore }

func (neverSavedCrew) CrewMembers(context.Context, domain.ProjectID) ([]domain.CrewMember, error) {
	return nil, nil
}

func (neverSavedCrew) ReplaceCrewMembers(context.Context, domain.ProjectID, []domain.CrewMember) error {
	return nil
}

func TestCrewStartReachesTheManagerWithItsSeat(t *testing.T) {
	st := newFakeStore()
	st.projects["mer"] = domain.ProjectRecord{ID: "mer", Config: domain.ProjectConfig{AgentConfig: domain.AgentConfig{Model: "project-model"}}}
	fc := &fakeCommander{}
	svc := NewWithDeps(Deps{Manager: fc, Store: st})

	if _, err := crew.New(neverSavedCrew{st}, svc).Start(context.Background(), "mer", "designer", "  Match the Figma frame  "); err != nil {
		t.Fatal(err)
	}
	if !fc.spawned {
		t.Fatal("the manager was never asked to spawn")
	}
	project, member, ok := sessionmanager.CrewMemberFromContext(fc.spawnCtx)
	if !ok || project != "mer" || member != "designer" {
		t.Fatalf("seat on the spawn = %q %q %v", project, member, ok)
	}
	cfg := fc.spawnedCfg
	if cfg.Kind != domain.KindWorker || cfg.RequestedMode != domain.SessionModeChat {
		t.Fatalf("kind %q, mode %q; want a chat worker", cfg.Kind, cfg.RequestedMode)
	}
	if cfg.DisplayName != "Designer" || !cfg.DisplayNameExplicit || cfg.Prompt != "Match the Figma frame" {
		t.Fatalf("name %q (explicit %v), prompt %q", cfg.DisplayName, cfg.DisplayNameExplicit, cfg.Prompt)
	}
}
