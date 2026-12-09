// Fork addition (Crew). Shared-checkout join: lets crew members (or `ao spawn --join`)
// attach to an existing live session's single-repo git worktree on the exact same
// branch and diff base without creating a second worktree, running setup scripts,
// or renaming the branch.
package sessionmanager

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// CrewSharedHarnessAllowed reports whether harness is safe to share a single
// git worktree across multiple live sessions (its system prompt stays outside
// the worktree and its hooks resolve sessions via AO_SESSION_ID).
func CrewSharedHarnessAllowed(harness domain.AgentHarness) bool {
	switch harness {
	case domain.HarnessClaudeCode, domain.HarnessCodex:
		return true
	default:
		return false
	}
}

// validateCrewJoin checks shared-checkout join preconditions up front so async
// spawns fail synchronously with the exact coded error rather than failing in
// the background after creating a seed row.
func (m *Manager) validateCrewJoin(ctx context.Context, project domain.ProjectRecord, cfg ports.SpawnConfig) (domain.SessionRecord, error) {
	if project.Kind.WithDefault() != domain.ProjectKindSingleRepo || cfg.ProjectID == "" {
		return domain.SessionRecord{}, apierr.Invalid("CREW_JOIN_PROJECT_MISMATCH", "Joining a shared checkout requires a single-repository git project", nil)
	}
	if !CrewSharedHarnessAllowed(cfg.Harness) {
		return domain.SessionRecord{}, apierr.Invalid("CREW_HARNESS_UNSUPPORTED_SHARED", "Only claude-code and codex sessions can share a checkout", map[string]any{"harness": string(cfg.Harness)})
	}
	owner, found, err := m.store.GetSession(ctx, cfg.JoinSession)
	if err != nil {
		return domain.SessionRecord{}, err
	}
	if !found || owner.IsTerminated {
		return domain.SessionRecord{}, apierr.Conflict("CREW_JOIN_OWNER_DEAD", "Cannot join a session that does not exist or has already ended", map[string]any{"joinSession": string(cfg.JoinSession)})
	}
	if owner.ProjectID != cfg.ProjectID {
		return domain.SessionRecord{}, apierr.Invalid("CREW_JOIN_PROJECT_MISMATCH", "Joined session must belong to the same project", map[string]any{"joinSession": string(cfg.JoinSession)})
	}
	if strings.TrimSpace(owner.Metadata.WorkspacePath) == "" {
		return domain.SessionRecord{}, apierr.Conflict("CREW_JOIN_OWNER_DEAD", "Owner session does not have a ready workspace path yet", map[string]any{"joinSession": string(cfg.JoinSession)})
	}
	return owner, nil
}

// crewAttach binds a joining session to the owner session's existing worktree
// via workspace.Restore without creating a worktree or branch.
func (m *Manager) crewAttach(ctx context.Context, project domain.ProjectRecord, cfg ports.SpawnConfig, _ domain.SessionID) (ports.WorkspaceInfo, *ports.WorkspaceProjectInfo, error) {
	owner, err := m.validateCrewJoin(ctx, project, cfg)
	if err != nil {
		return ports.WorkspaceInfo{}, nil, err
	}
	wsCfg := ports.WorkspaceConfig{
		ProjectID:     cfg.ProjectID,
		SessionID:     owner.ID,
		Kind:          owner.Kind,
		SessionPrefix: sessionPrefix(project),
		Branch:        owner.Metadata.Branch,
		BaseBranch:    project.Config.WorktreeBaseBranch(),
		BaseRef:       owner.Metadata.DiffBaseSHA,
	}
	ws, err := m.workspace.Restore(ctx, wsCfg)
	if err != nil {
		return ports.WorkspaceInfo{}, nil, err
	}
	if ws.Path == "" {
		ws.Path = owner.Metadata.WorkspacePath
	}
	if ws.Branch == "" {
		ws.Branch = owner.Metadata.Branch
	}
	if owner.Metadata.DiffBaseSHA != "" {
		ws.BaseRef = owner.Metadata.DiffBaseSHA
	}
	return ws, nil, nil
}

// isSharedWorkspaceSession reports whether another live session in the same
// project currently shares rec's workspace path.
func (m *Manager) isSharedWorkspaceSession(ctx context.Context, rec domain.SessionRecord) bool {
	if m.store == nil || rec.ProjectID == "" || strings.TrimSpace(rec.Metadata.WorkspacePath) == "" {
		return false
	}
	inUse, err := m.isWorkspaceInUse(ctx, rec.ProjectID, filepath.Clean(rec.Metadata.WorkspacePath), rec.ID)
	return err == nil && inUse
}

// provisionSpawnWorkspaceOrSkipJoined runs workspace provisioning unless this
// spawn joined an already-provisioned shared checkout.
func (m *Manager) provisionSpawnWorkspaceOrSkipJoined(ctx context.Context, project domain.ProjectRecord, id domain.SessionID, wsPath string, attr spawnAttribution, joinSession domain.SessionID) error {
	if joinSession != "" {
		return nil
	}
	return m.provisionSpawnWorkspace(ctx, project, id, wsPath, attr)
}

// startTaskNamingForSpawn starts automatic branch/task naming unless this spawn
// joined an existing shared checkout (whose branch must not be renamed).
func (m *Manager) startTaskNamingForSpawn(cfg ports.SpawnConfig, rec domain.SessionRecord, projectCfg domain.ProjectConfig) (func() generatedTaskName, context.CancelFunc) {
	if cfg.JoinSession != "" {
		return nil, func() {}
	}
	return m.startTaskNaming(cfg, rec, projectCfg)
}
