// Fork addition (Map): daemon adapter connecting codemap.Service to AO's project store
// and session workspace paths, plus contract types for Changes, Trace, and Crew overlay.
package codemap

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// ProjectLookup resolves a registered AO project record.
type ProjectLookup interface {
	GetProject(ctx context.Context, id string) (domain.ProjectRecord, bool, error)
}

// SessionLookup resolves a session record to verify project ownership.
type SessionLookup interface {
	GetSession(ctx context.Context, id domain.SessionID) (domain.SessionRecord, bool, error)
}

// SessionWorkspaceLookup resolves a session's worktree paths.
type SessionWorkspaceLookup interface {
	WorkspaceWatchPaths(ctx context.Context, id domain.SessionID) ([]string, error)
}

// DaemonCheckoutResolver resolves ?checkout= via session.Service.WorkspaceWatchPaths
// and falls back to ProjectRecord.Path.
type DaemonCheckoutResolver struct {
	Projects     ProjectLookup
	SessionStore SessionLookup
	Sessions     SessionWorkspaceLookup
}

// ResolveCheckout resolves the filesystem directory for projectID and optional session/worktree checkout ID.
func (r DaemonCheckoutResolver) ResolveCheckout(ctx context.Context, projectID, checkout string) (string, string, error) {
	if r.Projects == nil {
		return "", "", apierr.NotFound("CODEMAP_PROJECT_NOT_FOUND", fmt.Sprintf("Project %q not found", projectID))
	}
	proj, ok, err := r.Projects.GetProject(ctx, projectID)
	if err != nil {
		return "", "", err
	}
	if !ok {
		return "", "", apierr.NotFound("CODEMAP_PROJECT_NOT_FOUND", fmt.Sprintf("Project %q not found", projectID))
	}
	name := strings.TrimSpace(proj.DisplayName)
	if name == "" {
		name = filepath.Base(proj.Path)
	}
	checkout = strings.TrimSpace(checkout)
	if checkout == "" || checkout == "default" || checkout == proj.Path {
		return proj.Path, name, nil
	}
	if r.Sessions != nil && r.SessionStore != nil {
		sess, found, err := r.SessionStore.GetSession(ctx, domain.SessionID(checkout))
		if err != nil {
			return "", "", err
		}
		if !found || string(sess.ProjectID) != projectID {
			return "", "", apierr.NotFound("CODEMAP_CHECKOUT_NOT_FOUND", fmt.Sprintf("Checkout %q not found for project %q", checkout, projectID))
		}
		paths, err := r.Sessions.WorkspaceWatchPaths(ctx, domain.SessionID(checkout))
		if err == nil && len(paths) > 0 && strings.TrimSpace(paths[0]) != "" {
			return paths[0], name, nil
		}
	}
	return "", "", apierr.NotFound("CODEMAP_CHECKOUT_NOT_FOUND", fmt.Sprintf("Checkout %q not found for project %q", checkout, projectID))
}

// NewDaemonService wires codemap.Service for the AO daemon.
func NewDaemonService(dataDir string, store any, sessions SessionWorkspaceLookup) *Service {
	projLookup, _ := store.(ProjectLookup)
	sessLookup, _ := store.(SessionLookup)
	svc := NewService(dataDir, DaemonCheckoutResolver{
		Projects:     projLookup,
		SessionStore: sessLookup,
		Sessions:     sessions,
	})
	svc.rawStore = store
	return svc
}

// ChangesFile records one changed file from git diff --numstat.
type ChangesFile struct {
	Path    string `json:"path"`
	GroupID string `json:"groupId"`
	Pkg     string `json:"pkg"`
	Layer   string `json:"layer"`
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
	Total   int    `json:"total"`
}

// ChangesGroup aggregates diff lines per overview group.
type ChangesGroup struct {
	GroupID     string `json:"groupId"`
	Label       string `json:"label"`
	Layer       string `json:"layer"`
	Files       int    `json:"files"`
	Added       int    `json:"added"`
	Deleted     int    `json:"deleted"`
	Total       int    `json:"total"`
	BlastRadius bool   `json:"blastRadius,omitempty"`
}

// ChangesResponse is returned by GET /api/v1/projects/{id}/codemap/changes.
type ChangesResponse struct {
	Branch            string         `json:"branch"`
	Base              string         `json:"base"`
	CommitsAhead      int            `json:"commitsAhead"`
	FilesChanged      int            `json:"filesChanged"`
	TotalAdded        int            `json:"totalAdded"`
	TotalDeleted      int            `json:"totalDeleted"`
	WorktreeName      string         `json:"worktreeName"`
	ChangedGroups     []ChangesGroup `json:"changedGroups"`
	BlastRadiusGroups []string       `json:"blastRadiusGroups"`
	BlastRadiusPkgs   []string       `json:"blastRadiusPackages"`
	ChangedPackages   []string       `json:"changedPackages"`
	Files             []ChangesFile  `json:"files"`
	TestCommands      []string       `json:"testCommands"`
}

// TraceHop is one step along an end-to-end request trace.
type TraceHop struct {
	Step       int       `json:"step"`
	NodeID     string    `json:"nodeId"`
	Label      string    `json:"label"`
	ShortLabel string    `json:"shortLabel"`
	Lane       string    `json:"lane"` // "renderer", "desktop", "entry", "services", "storage", "database"
	EdgeKind   EdgeKind  `json:"edgeKind"`
	Provenance string    `json:"provenance"` // e.g., "call · tree-sitter", "IPC · Electron rule", "route · chi rule", "query · sqlc rule"
	Precision  Precision `json:"precision"`
	FilePath   string    `json:"filePath"`
	Line       int       `json:"line"`
	Side       bool      `json:"side,omitempty"` // true for parallel side-channel hops like Electron IPC secret
}

// TraceResponse is returned by GET /api/v1/projects/{id}/codemap/trace.
type TraceResponse struct {
	Name      string     `json:"name"`
	From      string     `json:"from"`
	To        string     `json:"to,omitempty"`
	Languages []string   `json:"languages"`
	FileCount int        `json:"fileCount"`
	Hops      []TraceHop `json:"hops"`
	CopyText  string     `json:"copyText"`
}

// CrewMemberMark summarizes files touched by one crew member on a job.
type CrewMemberMark struct {
	MemberID   string   `json:"memberId"`
	Name       string   `json:"name"`
	Role       string   `json:"role"`
	Status     string   `json:"status"` // "done", "editing", "next", "reading"
	Files      []string `json:"files"`
	Groups     []string `json:"groups"`
	ActiveFile string   `json:"activeFile,omitempty"`
	SessionID  string   `json:"sessionId,omitempty"`
}

// CrewPenSegment records one interval on the pen timeline scrubber.
type CrewPenSegment struct {
	MemberID string   `json:"memberId"`
	Name     string   `json:"name"`
	StartMin int      `json:"startMin"`
	EndMin   int      `json:"endMin"`
	Files    []string `json:"files"`
	Groups   []string `json:"groups"`
}

// CrewOverlayResponse is returned by GET /api/v1/projects/{id}/codemap/crew/{jobId}.
type CrewOverlayResponse struct {
	JobID              string           `json:"jobId"`
	Title              string           `json:"title"`
	Branch             string           `json:"branch"`
	Phase              string           `json:"phase"`
	PenMemberID        string           `json:"penMemberId,omitempty"`
	PenMemberName      string           `json:"penMemberName,omitempty"`
	DurationMinutes    int              `json:"durationMinutes"`
	TotalFiles         int              `json:"totalFiles"`
	Attributed         bool             `json:"attributed"`
	AttributionNote    string           `json:"attributionNote,omitempty"`
	Members            []CrewMemberMark `json:"members"`
	Timeline           []CrewPenSegment `json:"timeline"`
	UnattributedFiles  []string         `json:"unattributedFiles,omitempty"`
	UnattributedGroups []string         `json:"unattributedGroups,omitempty"`
}
