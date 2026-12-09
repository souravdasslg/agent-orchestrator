// Fork addition (Crew). Guards Claude continuation discovery when multiple live
// AO sessions share one workspace path (cwd alone can no longer uniquely
// attribute an unhooked continuation file to one session).
package usage

import (
	"context"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

type usageSessionLister interface {
	ListSessions(ctx context.Context, project domain.ProjectID) ([]domain.SessionRecord, error)
}

func (c *Collector) workspaceHasMultipleLiveSessions(ctx context.Context, session domain.SessionRecord) bool {
	ws := strings.TrimSpace(session.Metadata.WorkspacePath)
	if ws == "" || session.ProjectID == "" {
		return false
	}
	lister, ok := c.store.(usageSessionLister)
	if !ok {
		return false
	}
	sessions, err := lister.ListSessions(ctx, session.ProjectID)
	if err != nil {
		return false
	}
	return domain.WorkspaceSharedByOtherLiveSession(sessions, session.ID, ws)
}
