// Package crew is a fork addition (Crew): a project's crew of named agents,
// stored by the daemon, edited in the app's Crew settings, and started as
// ordinary sessions that know who they are and who else is on the crew.
package crew

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/skillbridge"
)

// Store is the crew's persistence boundary.
type Store interface {
	GetProject(ctx context.Context, id string) (domain.ProjectRecord, bool, error)
	CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	ReplaceCrewMembers(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) error
}

// Sessions starts a member's session.
type Sessions interface {
	Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error)
}

// Service reads, saves and starts a project's crew.
type Service struct {
	store    Store
	sessions Sessions
}

// New returns a crew service.
func New(store Store, sessions Sessions) *Service {
	return &Service{store: store, sessions: sessions}
}

// List returns a project's crew: what it saved, or the defaults. The project
// is checked first, even with a crew saved: an archived project keeps its
// rows.
func (s *Service) List(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return nil, err
	}
	saved, err := s.store.CrewMembers(ctx, projectID)
	if err != nil {
		return nil, err
	}
	return domain.CrewOrDefaults(saved), nil
}

// Replace saves a project's whole crew in its new order. A member sent
// without an id is new and gets one from its name.
func (s *Service) Replace(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) ([]domain.CrewMember, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return nil, err
	}
	return s.save(ctx, projectID, crew)
}

func (s *Service) save(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) ([]domain.CrewMember, error) {
	crew = domain.NormalizeCrew(crew)
	var invalid *domain.CrewError
	if errors.As(domain.ValidateCrew(crew), &invalid) {
		return nil, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
	}
	if err := s.store.ReplaceCrewMembers(ctx, projectID, crew); err != nil {
		return nil, err
	}
	return crew, nil
}

// AgentFile is an agent defined in the project's .claude/agents, which the
// crew can take in.
type AgentFile struct {
	// Path is relative to the project, such as ".claude/agents/qa.md".
	Path        string
	Name        string
	Description string
}

// agentsDir is where a project keeps its agent files, relative to the project
// and with forward slashes, as an AgentFile's Path is written.
const agentsDir = ".claude/agents/"

// Importable lists the agents defined in the project's .claude/agents folder
// that fit on a crew.
func (s *Service) Importable(ctx context.Context, projectID domain.ProjectID) ([]AgentFile, error) {
	project, err := s.project(ctx, projectID)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(project.Path, filepath.FromSlash(agentsDir))
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, errors.Errorf("read %s: %w", dir, err)
	}
	var files []AgentFile
	for _, entry := range entries {
		if file, _, ok := readAgentFile(project.Path, agentsDir+entry.Name()); ok {
			files = append(files, file)
		}
	}
	return files, nil
}

// Import takes one agent file from the project's .claude/agents in as a new
// member who reads and talks, under a name no member has, and saves the crew.
// The app picks the look, since it owns the palette.
func (s *Service) Import(ctx context.Context, projectID domain.ProjectID, path, look string) ([]domain.CrewMember, error) {
	project, err := s.project(ctx, projectID)
	if err != nil {
		return nil, err
	}
	file, instructions, ok := readAgentFile(project.Path, path)
	if !ok {
		return nil, apierr.NotFound("CREW_AGENT_FILE_NOT_FOUND", fmt.Sprintf("The project has no agent file %q that fits on a crew", path))
	}
	saved, err := s.store.CrewMembers(ctx, projectID)
	if err != nil {
		return nil, err
	}
	crew := domain.CrewOrDefaults(saved)
	return s.save(ctx, projectID, append(crew, domain.CrewMember{
		Role:         domain.CrewRoleMember,
		Name:         domain.FreeCrewName(file.Name, crew),
		Look:         look,
		Description:  file.Description,
		Instructions: instructions,
		Access:       domain.CrewAccessReads,
		ImportedFrom: file.Path,
	}))
}

// readAgentFile reads one agent file, named by its path in the project, if
// it fits on a crew: a plain .md file directly in .claude/agents, with a name,
// and instructions short enough to keep whole.
func readAgentFile(projectPath, path string) (file AgentFile, instructions string, ok bool) {
	name, inAgents := strings.CutPrefix(path, agentsDir)
	if !inAgents || name == "" || strings.ContainsAny(name, `/\`) || !strings.EqualFold(filepath.Ext(name), ".md") {
		return AgentFile{}, "", false
	}
	full := filepath.Join(projectPath, filepath.FromSlash(path))
	if info, err := os.Lstat(full); err != nil || !info.Mode().IsRegular() {
		return AgentFile{}, "", false
	}
	doc, ok := skillbridge.ReadDocument(full)
	// A request body is always text; a file may not be.
	if !ok || doc.Name == "" || !utf8.ValidString(doc.Body) {
		return AgentFile{}, "", false
	}
	// Instructions are never cut: a file too long for a crew isn't offered.
	if len(doc.Body) > domain.MaxCrewInstructions && utf8.RuneCountInString(doc.Body) > domain.MaxCrewInstructions {
		return AgentFile{}, "", false
	}
	// Agent files often carry long, multi-line descriptions with examples;
	// the roster takes their first line, and the name is cut to fit.
	return AgentFile{
		Path:        path,
		Name:        clip(firstLine(doc.Name), domain.MaxCrewNameLength),
		Description: clip(firstLine(doc.Description), domain.MaxCrewDescriptionLength),
	}, doc.Body, true
}

func firstLine(text string) string {
	for line := range strings.Lines(text) {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return ""
}

// clip cuts text to at most limit characters, the "…" that ends a cut
// included.
func clip(text string, limit int) string {
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	return domain.CapSingleLine(text, limit-1)
}

// Start opens a chat session for one member of the project's crew, named by
// id or by name, on the member's own agent or the project's worker agent. The
// session knows who it is and the rest of the crew.
func (s *Service) Start(ctx context.Context, projectID domain.ProjectID, ref, prompt string) (domain.CrewMember, domain.Session, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewMember{}, domain.Session{}, err
	}
	member, ok := domain.FindCrewMember(crew, ref)
	if !ok {
		return domain.CrewMember{}, domain.Session{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", strings.TrimSpace(ref)))
	}
	session, _, _, err := s.sessions.Spawn(ctx, ports.SpawnConfig{
		ProjectID:           projectID,
		Kind:                domain.KindWorker,
		Harness:             member.Harness,
		AgentConfig:         ports.AgentConfig{Model: member.Model},
		RequestedMode:       domain.SessionModeChat,
		Prompt:              strings.TrimSpace(prompt),
		DisplayName:         member.Name,
		DisplayNameExplicit: true,
		CrewMemberID:        member.ID,
	})
	return member, session, err
}

// project looks up a project the crew can belong to: an archived one counts
// as missing, as it does for the project API.
func (s *Service) project(ctx context.Context, projectID domain.ProjectID) (domain.ProjectRecord, error) {
	project, ok, err := s.store.GetProject(ctx, string(projectID))
	if err != nil {
		return domain.ProjectRecord{}, errors.Errorf("get project %s: %w", projectID, err)
	}
	if !ok || !project.ArchivedAt.IsZero() {
		return domain.ProjectRecord{}, apierr.NotFound("PROJECT_NOT_FOUND", "Unknown project. Register it with `ao project add`")
	}
	return project, nil
}
