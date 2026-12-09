// Fork addition (Crew): tests that multiple live sessions sharing a workspace
// suppress cwd-only Claude continuation discovery to prevent cross-attribution.
package usage

import (
	"context"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

func TestWorkspaceHasMultipleLiveSessions(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Now().UTC().Truncate(time.Second)
	if err := st.UpsertProject(ctx, domain.ProjectRecord{ID: "mer", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	sharedPath := t.TempDir()
	s1 := domain.SessionRecord{
		ID: "mer-1", ProjectID: "mer", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
		Metadata: domain.SessionMetadata{WorkspacePath: sharedPath}, CreatedAt: now, UpdatedAt: now,
	}
	if _, err := st.CreateSession(ctx, s1); err != nil {
		t.Fatal(err)
	}

	c := &Collector{store: st}
	if c.workspaceHasMultipleLiveSessions(ctx, s1) {
		t.Fatalf("single live session reported as shared")
	}

	s2 := s1
	s2.ID = "mer-2"
	if _, err := st.CreateSession(ctx, s2); err != nil {
		t.Fatal(err)
	}
	if !c.workspaceHasMultipleLiveSessions(ctx, s1) {
		t.Fatalf("two live sessions sharing workspacePath not detected")
	}

	// Terminating s2 restores single-session status.
	s2.IsTerminated = true
	if err := st.UpdateSession(ctx, s2); err != nil {
		t.Fatal(err)
	}
	if c.workspaceHasMultipleLiveSessions(ctx, s1) {
		t.Fatalf("terminated peer still counted as live shared session")
	}
}
