// Fork addition (Crew): tests refusing cloud moves on shared worktrees and
// refusing PR claims by non-Captain crew job members.
package session

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

func TestCrewGuards_MoveAndClaimPR(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Now().UTC().Truncate(time.Second)
	if err := st.UpsertProject(ctx, domain.ProjectRecord{ID: "mer", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	shared := t.TempDir()
	captainRec := domain.SessionRecord{
		ID: "mer-1", ProjectID: "mer", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
		Metadata: domain.SessionMetadata{WorkspacePath: shared, Branch: "crew/test"}, CreatedAt: now, UpdatedAt: now,
	}
	builderRec := captainRec
	builderRec.ID = "mer-2"
	if _, err := st.CreateSession(ctx, captainRec); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateSession(ctx, builderRec); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateCrewJob(ctx, domain.CrewJob{
		ID: "job-1", ProjectID: "mer", Title: "Test", InputText: "Test", Phase: domain.CrewJobPhaseRunning,
		Branch: "crew/test", CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.RecordCrewJobSeat(ctx, "mer-1", "captain", "job-1"); err != nil {
		t.Fatal(err)
	}
	if err := st.RecordCrewJobSeat(ctx, "mer-2", "builder", "job-1"); err != nil {
		t.Fatal(err)
	}

	svc := &Service{store: st}

	// Move refused for shared worktree / crew job session.
	if err := svc.refuseSharedMove(ctx, builderRec); err == nil {
		t.Fatal("expected MOVE_SHARED_WORKTREE")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "MOVE_SHARED_WORKTREE" {
			t.Fatalf("move err = %v, want MOVE_SHARED_WORKTREE", err)
		}
	}

	// ClaimPR allowed for Captain, refused for Builder.
	if err := svc.refuseNonCaptainClaimPR(ctx, captainRec); err != nil {
		t.Fatalf("Captain ClaimPR refused: %v", err)
	}
	if err := svc.refuseNonCaptainClaimPR(ctx, builderRec); err == nil {
		t.Fatal("Builder ClaimPR allowed")
	} else {
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Code != "CLAIM_PR_CREW_CAPTAIN_ONLY" {
			t.Fatalf("claim err = %v, want CLAIM_PR_CREW_CAPTAIN_ONLY", err)
		}
	}
}
