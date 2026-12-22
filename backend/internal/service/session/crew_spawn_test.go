package session

// Fork addition (Crew): a crew member started through this service still
// names its member when the spawn reaches the session manager.

import (
	"context"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
)

// neverSavedCrew is a project store whose projects have not saved a crew.
type neverSavedCrew struct {
	crew.Store
	*fakeStore
}

func (n neverSavedCrew) GetProject(ctx context.Context, id string) (domain.ProjectRecord, bool, error) {
	return n.fakeStore.GetProject(ctx, id)
}

func (n neverSavedCrew) GetSession(ctx context.Context, id domain.SessionID) (domain.SessionRecord, bool, error) {
	return n.fakeStore.GetSession(ctx, id)
}

func (n neverSavedCrew) ListSessions(ctx context.Context, project domain.ProjectID) ([]domain.SessionRecord, error) {
	return n.fakeStore.ListSessions(ctx, project)
}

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

	if _, _, err := crew.New(neverSavedCrew{fakeStore: st}, svc).Start(context.Background(), "mer", "designer", "Match the Figma frame"); err != nil {
		t.Fatal(err)
	}
	if !fc.spawned {
		t.Fatal("the manager was never asked to spawn")
	}
	cfg := fc.spawnedCfg
	if cfg.CrewMemberID != "designer" || cfg.ProjectID != "mer" {
		t.Fatalf("seat on the spawn = %q in %q", cfg.CrewMemberID, cfg.ProjectID)
	}
	if cfg.Kind != domain.KindWorker || cfg.RequestedMode != domain.SessionModeChat {
		t.Fatalf("kind %q, mode %q; want a chat worker", cfg.Kind, cfg.RequestedMode)
	}
	if cfg.DisplayName != "Designer" || !cfg.DisplayNameExplicit || cfg.Prompt != "Match the Figma frame" {
		t.Fatalf("name %q (explicit %v), prompt %q", cfg.DisplayName, cfg.DisplayNameExplicit, cfg.Prompt)
	}
}
