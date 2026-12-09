// Fork addition (Crew). Disables file rollback and per-turn worktree snapshots
// whenever a session shares its worktree with another live session or belongs
// to a crew job, so rolling back one member's turn can never revert teammates'
// edits.
package chat

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const sharedWorkspaceRollbackReason = "files are shared with the crew"

type sharedWorkspaceSessionLister interface {
	ListSessions(ctx context.Context, project domain.ProjectID) ([]domain.SessionRecord, error)
}

type crewSeatChecker interface {
	CrewSeatDetails(ctx context.Context, sessionID domain.SessionID) (memberID, jobID string, found bool, err error)
}

func isSharedWorkspaceRecord(ctx context.Context, sessions any, rec domain.SessionRecord) bool {
	if checker, ok := sessions.(crewSeatChecker); ok {
		if _, jobID, found, err := checker.CrewSeatDetails(ctx, rec.ID); err == nil && found && jobID != "" {
			return true
		}
	}
	ws := strings.TrimSpace(rec.Metadata.WorkspacePath)
	if ws == "" || rec.ProjectID == "" {
		return false
	}
	lister, ok := sessions.(sharedWorkspaceSessionLister)
	if !ok {
		return false
	}
	peers, err := lister.ListSessions(ctx, rec.ProjectID)
	if err != nil {
		return false
	}
	want := filepath.Clean(ws)
	for _, peer := range peers {
		if peer.ID == rec.ID || peer.IsTerminated {
			continue
		}
		if peer.Metadata.WorkspacePath != "" && filepath.Clean(peer.Metadata.WorkspacePath) == want {
			return true
		}
	}
	return false
}

func (s *Service) isSharedWorkspace(ctx context.Context, rec domain.SessionRecord) bool {
	return isSharedWorkspaceRecord(ctx, s.sessions, rec)
}

type sharedWorkspaceSessionReader interface {
	GetSession(ctx context.Context, id domain.SessionID) (domain.SessionRecord, bool, error)
}

func (c *Controller) isSharedWorkspace(ctx context.Context) bool {
	if c.store == nil || c.workspacePath == "" {
		return false
	}
	reader, ok := c.store.(sharedWorkspaceSessionReader)
	if !ok {
		return false
	}
	rec, found, err := reader.GetSession(ctx, c.sessionID)
	if err != nil || !found {
		return false
	}
	return isSharedWorkspaceRecord(ctx, c.store, rec)
}
