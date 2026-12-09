// Fork addition (Crew). Shared-worktree spawn attachment helper, kept out of
// upstream session_manager/manager.go so writeSpawnAttachments stays a 1-line hook.
package sessionmanager

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/attachmentstore"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// writeCrewSpawnAttachments writes spawn attachments under `.ao/attachments/<id>/`
// when id shares a worktree with another live session. Returns handled=false for
// ordinary single-session workspaces so upstream's default path runs unchanged.
func (m *Manager) writeCrewSpawnAttachments(ctx context.Context, id domain.SessionID, workspacePath string, attachments []ports.SpawnAttachment) ([]string, bool, error) {
	if m.store == nil {
		return nil, false, nil
	}
	rec, ok, err := m.store.GetSession(ctx, id)
	if err != nil {
		return nil, false, nil //nolint:nilerr // fall back to default attachment path on lookup error
	}
	if !ok || !m.isSharedWorkspaceSession(ctx, rec) {
		return nil, false, nil
	}
	dir := attachmentstore.WorkspaceDirFor(id, true)
	refs := make([]string, len(attachments))
	for i, a := range attachments {
		name := spawnAttachmentName(i, a)
		if err := m.attachments.PutSourceScoped(ctx, id, workspacePath, name, attachmentSource(a), true); err != nil {
			return nil, true, errors.Errorf("write attachment %d: %w", i+1, err)
		}
		refs[i] = dir + "/" + name
	}
	return refs, true, nil
}
