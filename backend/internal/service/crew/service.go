// Package crew is a fork addition (Crew): a project's crew of named agents,
// stored by the daemon, edited in the app's Crew settings, and started as
// ordinary sessions that know who they are and who else is on the crew.
package crew

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"gopkg.in/yaml.v3"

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

// List returns a project's crew: what it saved, or the defaults.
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

// Replace saves a project's whole crew. The Captain stays: its id keeps the
// captain's role.
func (s *Service) Replace(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) ([]domain.CrewMember, error) {
	if err := domain.ValidateCrew(crew); err != nil {
		reason := strings.TrimPrefix(err.Error(), domain.ErrInvalidCrew.Error()+": ")
		return nil, apierr.Invalid("CREW_INVALID", reason, nil)
	}
	current, err := s.List(ctx, projectID)
	if err != nil {
		return nil, err
	}
	captain := current[slices.IndexFunc(current, func(member domain.CrewMember) bool { return member.Role == domain.CrewRoleCaptain })]
	if kept, ok := domain.CrewMemberByID(crew, captain.ID); !ok || kept.Role != domain.CrewRoleCaptain {
		return nil, apierr.Invalid("CREW_CAPTAIN_REQUIRED", fmt.Sprintf("The crew keeps its Captain (%s)", captain.Name), nil)
	}
	if err := s.store.ReplaceCrewMembers(ctx, projectID, crew); err != nil {
		return nil, err
	}
	return crew, nil
}

// AgentFile is an agent defined in the project's .claude/agents, which the
// app can bring in as a crew member.
type AgentFile struct {
	// Path is relative to the project, such as ".claude/agents/qa.md".
	Path         string
	Name         string
	Description  string
	Instructions string
}

const agentFileLimit = 256 << 10

// Importable lists the agents defined in the project's .claude/agents folder,
// skipping files that have no name.
func (s *Service) Importable(ctx context.Context, projectID domain.ProjectID) ([]AgentFile, error) {
	project, err := s.project(ctx, projectID)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(project.Path, ".claude", "agents")
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return []AgentFile{}, nil
	}
	if err != nil {
		return nil, errors.Errorf("read %s: %w", dir, err)
	}
	files := []AgentFile{}
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !strings.EqualFold(filepath.Ext(entry.Name()), ".md") {
			continue
		}
		file, ok := readAgentFile(filepath.Join(dir, entry.Name()))
		if !ok {
			continue
		}
		file.Path = filepath.ToSlash(filepath.Join(".claude", "agents", entry.Name()))
		files = append(files, file)
	}
	return files, nil
}

func readAgentFile(path string) (AgentFile, bool) {
	handle, err := os.Open(path)
	if err != nil {
		return AgentFile{}, false
	}
	defer func() { _ = handle.Close() }()
	data, err := io.ReadAll(io.LimitReader(handle, agentFileLimit))
	if err != nil {
		return AgentFile{}, false
	}
	front, body, ok := skillbridge.SplitFrontmatter(data)
	if !ok {
		return AgentFile{}, false
	}
	var meta struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
	}
	if yaml.Unmarshal(front, &meta) != nil || strings.TrimSpace(meta.Name) == "" {
		return AgentFile{}, false
	}
	instructions := strings.TrimSpace(string(body))
	// Instructions are never cut: a file too long for a crew isn't offered.
	if utf8.RuneCountInString(instructions) > domain.MaxCrewInstructions {
		return AgentFile{}, false
	}
	// Agent files often carry long, multi-line descriptions with examples;
	// the roster takes their first line, and the name is cut to fit.
	return AgentFile{
		Name:         clip(firstLine(meta.Name), domain.MaxCrewNameLength),
		Description:  clip(firstLine(meta.Description), domain.MaxCrewDescriptionLength),
		Instructions: instructions,
	}, true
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
// id or by name in any case, on the member's own agent or the project's worker
// agent. The session knows who it is and the rest of the crew.
func (s *Service) Start(ctx context.Context, projectID domain.ProjectID, ref, prompt string) (domain.CrewMember, domain.Session, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewMember{}, domain.Session{}, err
	}
	member, ok := domain.CrewMemberByID(crew, ref)
	if !ok {
		index := slices.IndexFunc(crew, func(member domain.CrewMember) bool { return strings.EqualFold(member.Name, ref) })
		if index < 0 {
			return domain.CrewMember{}, domain.Session{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", ref))
		}
		member = crew[index]
	}
	session, _, _, err := s.sessions.Spawn(ctx, ports.SpawnConfig{
		ProjectID:           projectID,
		Kind:                domain.KindWorker,
		Harness:             domain.AgentHarness(member.Harness),
		AgentConfig:         ports.AgentConfig{Model: member.Model},
		RequestedMode:       domain.SessionModeChat,
		Prompt:              strings.TrimSpace(prompt),
		DisplayName:         member.Name,
		DisplayNameExplicit: true,
		CrewMemberID:        member.ID,
	})
	return member, session, err
}

func (s *Service) project(ctx context.Context, projectID domain.ProjectID) (domain.ProjectRecord, error) {
	if projectID == "" {
		return domain.ProjectRecord{}, apierr.Invalid("PROJECT_ID_REQUIRED", "projectId is required", nil)
	}
	project, ok, err := s.store.GetProject(ctx, string(projectID))
	if err != nil {
		return domain.ProjectRecord{}, errors.Errorf("get project %s: %w", projectID, err)
	}
	if !ok {
		return domain.ProjectRecord{}, apierr.NotFound("PROJECT_NOT_FOUND", "Unknown project. Register it with `ao project add`")
	}
	return project, nil
}
