// Fork addition (Crew). Shared-worktree spawn attachment helper, kept out of
// upstream session_manager/manager.go so writeSpawnAttachments stays a 1-line hook.
package sessionmanager

import (
	"context"
	"os"
	"path/filepath"

	"github.com/aoagents/agent-orchestrator/backend/internal/attachmentstore"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// writeCrewSpawnAttachments writes spawn attachments under `.ao/attachments/<id>/`
// when id belongs to a crew job or shares workspacePath with another live session.
func (m *Manager) writeCrewSpawnAttachments(ctx context.Context, id domain.SessionID, workspacePath string, attachments []ports.SpawnAttachment) ([]string, bool, error) {
	if m.store == nil {
		return nil, false, nil
	}
	scoped := m.isCrewJobSession(ctx, id)
	if !scoped {
		if rec, ok, err := m.store.GetSession(ctx, id); err == nil && ok {
			rec.Metadata.WorkspacePath = workspacePath
			scoped = m.isSharedWorkspaceSession(ctx, rec)
		}
	}
	if !scoped {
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

func (m *Manager) shouldUseScopedAttachments(ctx context.Context, rec domain.SessionRecord) bool {
	if m.isCrewJobSession(ctx, rec.ID) {
		return true
	}
	if rec.Metadata.WorkspacePath != "" {
		scopedDir := filepath.Join(rec.Metadata.WorkspacePath, filepath.FromSlash(attachmentstore.WorkspaceDirFor(rec.ID, true)))
		if info, err := os.Stat(scopedDir); err == nil && info.IsDir() {
			return true
		}
	}
	return m.isSharedWorkspaceSession(ctx, rec)
}
