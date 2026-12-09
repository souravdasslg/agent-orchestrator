// Fork addition (Crew). Shared-checkout teardown safety: when a session killed
// synchronously shares its worktree with another live session in the same
// project, terminate this session without running PreRemove hooks, touching
// agent workspace files, or removing the worktree. The last live session to
// end sees inUse == false and removes the worktree normally.
package sessionmanager

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// preserveSharedWorkspaceOnKill checks under the project's workspace gate
// whether another non-terminated session still uses ws.Path. When true, it
// records rec's termination and preserved cleanup disposition before releasing
// the gate so a concurrent kill of the last remaining session sees rec as
// terminated and removes the worktree exactly once.
func (m *Manager) preserveSharedWorkspaceOnKill(ctx context.Context, rec domain.SessionRecord, ws ports.WorkspaceInfo, workspaceProject bool) (bool, error) {
	if ws.Path == "" || workspaceProject || rec.ProjectID == "" {
		return false, nil
	}
	releaseGate := m.acquireWorkspaceGate(rec.ProjectID)
	defer releaseGate()

	inUse, err := m.isWorkspaceInUse(ctx, rec.ProjectID, ws.Path, rec.ID)
	if err != nil {
		return false, err
	}
	if !inUse {
		return false, nil
	}
	if err := m.recordTermination(ctx, rec.ID, true); err != nil {
		return false, err
	}
	m.recordSettledWorkspaceCleanup(ctx, rec, domain.DispositionNotApplicable)
	return true, nil
}
