// Fork addition (Crew). Exposes upstream task naming prompt, timeout, parser,
// and shared-checkout branch rename from task_naming.go so crew jobs get
// contextual titles and git branch names without copying upstream logic.
package sessionmanager

import (
	"context"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// CrewJobNamingSystemPrompt reuses upstream's task naming system prompt.
const CrewJobNamingSystemPrompt = taskNamingSystemPrompt

// CrewJobNamingTimeout reuses upstream's task naming timeout.
const CrewJobNamingTimeout = taskNamingTimeout

// ParseCrewJobName extracts both the generated title and contextual branch slug
// using upstream's parseTaskName helper.
func ParseCrewJobName(raw string) (string, string) {
	parsed := parseTaskName(raw, generatedTaskName{})
	return parsed.Title, parsed.Slug
}

// RenameCrewJobBranch renames a crew job's shared checkout branch to crew/<slug>
// and updates every seated session's recorded branch under the project gate.
func (m *Manager) RenameCrewJobBranch(
	ctx context.Context,
	ownerSessionID domain.SessionID,
	oldBranch, slug string,
	seatSessionIDs []domain.SessionID,
) (string, error) {
	slug = taskSlug(slug)
	if ownerSessionID == "" || oldBranch == "" || slug == "" {
		return oldBranch, nil
	}
	targetBranch := "crew/" + slug
	if targetBranch == oldBranch {
		return oldBranch, nil
	}
	namer, ok := m.workspace.(ports.WorkspaceTaskNamer)
	if !ok {
		return oldBranch, nil
	}
	owner, found, err := m.store.GetSession(ctx, ownerSessionID)
	if err != nil || !found || owner.IsTerminated || strings.TrimSpace(owner.Metadata.WorkspacePath) == "" {
		return oldBranch, err
	}
	gate := m.workspaceGate(owner.ProjectID)
	gate.Lock()
	defer gate.Unlock()

	renameCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), taskBranchRenameTimeout)
	defer cancel()
	current, found, err := m.store.GetSession(renameCtx, ownerSessionID)
	if err != nil {
		return oldBranch, err
	}
	if !found || current.IsTerminated || current.Metadata.Branch != oldBranch || current.Metadata.WorkspacePath != owner.Metadata.WorkspacePath {
		return oldBranch, errors.New("crew owner workspace changed before branch naming finished")
	}
	info := ports.WorkspaceProjectInfo{
		Root: ports.WorkspaceInfo{
			Path:   current.Metadata.WorkspacePath,
			Branch: oldBranch,
		},
	}
	held, err := namer.RenameTaskBranch(renameCtx, info, targetBranch)
	if err != nil || held.Root.Branch == "" || held.Root.Branch == oldBranch {
		return oldBranch, err
	}
	seen := map[domain.SessionID]bool{}
	for _, sid := range append([]domain.SessionID{ownerSessionID}, seatSessionIDs...) {
		if sid == "" || seen[sid] {
			continue
		}
		seen[sid] = true
		_ = m.recordTaskBranch(renameCtx, sid, oldBranch, held)
	}
	return held.Root.Branch, nil
}
