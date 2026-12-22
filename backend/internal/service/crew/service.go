// Package crew is a fork addition (Crew): a project's crew of named agents,
// stored by the daemon, edited in the app's Crew settings, and started as
// ordinary sessions that know who they are and who else is on the crew.
package crew

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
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
	GetSession(ctx context.Context, id domain.SessionID) (domain.SessionRecord, bool, error)
	CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	ReplaceCrewMembers(ctx context.Context, projectID domain.ProjectID, crew []domain.CrewMember) error
	CrewSeatDetails(ctx context.Context, sessionID domain.SessionID) (memberID, jobID string, found bool, err error)
	CreateCrewJob(ctx context.Context, job domain.CrewJob) error
	GetCrewJob(ctx context.Context, jobID string) (domain.CrewJob, bool, error)
	ListCrewJobs(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewJob, error)
	UpdateCrewJobPlan(ctx context.Context, jobID string, phase domain.CrewJobPhase, plan domain.CrewPlan, splits []domain.CrewPlanSplit, seats []domain.CrewJobSeat, tasks []domain.CrewTask, now time.Time) error
	UpdateCrewJobOwner(ctx context.Context, jobID string, owner domain.SessionID, now time.Time) error
	UpdateCrewJobPen(ctx context.Context, jobID, penMemberID string, queue []domain.CrewPenQueueItem, now time.Time) error
	UpdateCrewJobPR(ctx context.Context, jobID, prURL string, prNumber int, now time.Time) error
	ApproveCrewJob(ctx context.Context, jobID string, approvedAt time.Time) error
	UpdateCrewJobPausedAt(ctx context.Context, jobID string, pausedAt *time.Time, now time.Time) error
	UpdateCrewJobBranch(ctx context.Context, jobID, oldBranch, newBranch string, now time.Time) (bool, error)
	UpdateCrewJobPhase(ctx context.Context, jobID string, phase domain.CrewJobPhase, now time.Time) error
	UpdateCrewJobTitle(ctx context.Context, jobID, title string, source domain.CrewJobTitleSource, now time.Time) error
	ApplyCrewJobGeneratedTitle(ctx context.Context, jobID, title string, source domain.CrewJobTitleSource, now time.Time) (bool, error)
	UpdateCrewJobArchivedAt(ctx context.Context, jobID string, archivedAt *time.Time, now time.Time) error
	UpdateCrewJob(ctx context.Context, jobID string, title *string, source domain.CrewJobTitleSource, updateArchived bool, archivedAt *time.Time, now time.Time) error
	UpsertCrewJobSeat(ctx context.Context, seat domain.CrewJobSeat) error
	ClearCrewJobSeatCompletedAt(ctx context.Context, jobID, memberID string) error
	SessionInterruptedSince(ctx context.Context, sessionID domain.SessionID, at time.Time) (bool, error)
	CrewJobSeatBySession(ctx context.Context, sessionID domain.SessionID) (domain.CrewJobSeat, bool, error)
	AppendCrewMessage(ctx context.Context, msg domain.CrewRoomMessage, agentMsgDelta, budgetDelta int) (domain.CrewRoomMessage, error)
	GetCrewMessage(ctx context.Context, id string) (domain.CrewRoomMessage, bool, error)
	ListCrewMessagesAfter(ctx context.Context, jobID string, afterSequence int64) ([]domain.CrewRoomMessage, error)
	ListRecentCrewMessagesByAuthor(ctx context.Context, jobID string, authorKind domain.CrewAuthorKind, authorID string, since time.Time) ([]domain.CrewRoomMessage, error)
	UpsertCrewTask(ctx context.Context, task domain.CrewTask) (domain.CrewTask, error)
	CreateCrewRecord(ctx context.Context, rec domain.CrewRecord) (domain.CrewRecord, error)
	GetCrewRecord(ctx context.Context, id string) (domain.CrewRecord, bool, error)
	ListCrewRecords(ctx context.Context, projectID domain.ProjectID, kind domain.CrewRecordKind, status string) ([]domain.CrewRecord, error)
	UpdateCrewRecord(ctx context.Context, rec domain.CrewRecord) error
	GetCrewProfile(ctx context.Context, projectID domain.ProjectID) (domain.CrewProfile, error)
	PutCrewProfile(ctx context.Context, projectID domain.ProjectID, profile domain.CrewProfile) (domain.CrewProfile, error)
	CountCrewMemory(ctx context.Context, projectID domain.ProjectID) (int, error)
	CreateCrewMemory(ctx context.Context, note domain.CrewMemoryNote) (domain.CrewMemoryNote, error)
	GetCrewMemory(ctx context.Context, projectID domain.ProjectID, noteID string) (domain.CrewMemoryNote, bool, error)
	ListCrewMemory(ctx context.Context, projectID domain.ProjectID, includeArchived bool) ([]domain.CrewMemoryNote, error)
	UpdateCrewMemory(ctx context.Context, note domain.CrewMemoryNote) (bool, error)
	DeleteCrewMemory(ctx context.Context, projectID domain.ProjectID, noteID string) (bool, error)
}

// Sessions starts a member's session.
type Sessions interface {
	Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error)
}

type sessionKiller interface {
	Kill(ctx context.Context, id domain.SessionID) (bool, error)
}

// Relay delivers a room message to a member's live or hibernated chat session.
type Relay interface {
	RelaySessionChatTurn(ctx context.Context, id domain.SessionID, text, clientMessageID string, options ports.MessageDeliveryOptions) (string, error)
}

// SessionPauser stops a member's running turn, and later sends what was held for it.
type SessionPauser interface {
	PauseSession(ctx context.Context, id domain.SessionID) error
	ResumeSession(ctx context.Context, id domain.SessionID) error
}

// SessionResumer relaunches an exited member session before relaying a turn.
type SessionResumer interface {
	ResumeCrewSession(ctx context.Context, id domain.SessionID) error
}

// Option configures optional crew service dependencies.
type Option func(*Service)

// WithRelay wires live chat-turn delivery for room @mentions.
func WithRelay(relay Relay) Option {
	return func(s *Service) { s.relay = relay }
}

// WithSessionPauser wires PauseJob and ResumeJob to the members' chats.
func WithSessionPauser(pauser SessionPauser) Option {
	return func(s *Service) { s.pauser = pauser }
}

// WithSessionResumer wires exited-session relaunch before relaying turns or resuming a job.
func WithSessionResumer(resumer SessionResumer) Option {
	return func(s *Service) { s.resumer = resumer }
}

// WithApprovalSecret stores the per-launch desktop approval secret in memory only.
func WithApprovalSecret(secret string) Option {
	return func(s *Service) { s.approvalSecret = secret }
}

// WithStructuredPlanApprover wires structured plan approval when a crew job plan is approved.
func WithStructuredPlanApprover(fn func(ctx context.Context, jobID, secret string) error) Option {
	return func(s *Service) { s.structuredApprover = fn }
}

// WithFeaturesMovedToSpecs reports whether a project's F-n feature ledger has moved to specs/.
func WithFeaturesMovedToSpecs(fn func(ctx context.Context, projectID domain.ProjectID) bool) Option {
	return func(s *Service) { s.featuresMovedToSpecs = fn }
}

// WithClock overrides the service clock (used in tests).
func WithClock(clock func() time.Time) Option {
	return func(s *Service) {
		if clock != nil {
			s.now = clock
		}
	}
}

type rateBucket struct {
	tokens float64
	last   time.Time
}

// Service reads, saves, starts, and runs a project's crew, jobs, room, and PM records.
type Service struct {
	store                Store
	sessions             Sessions
	relay                Relay
	pauser               SessionPauser
	busyNotifier         BusyRoomNotifier
	resumer              SessionResumer
	namer                TaskNamer
	branchRenamer        BranchRenamer
	bgCtx                context.Context
	prRunner             PRRunner
	prClaimer            PRClaimer
	approvalSecret       string
	structuredApprover   func(ctx context.Context, jobID, secret string) error
	featuresMovedToSpecs func(ctx context.Context, projectID domain.ProjectID) bool
	now                  func() time.Time
	newID                func(prefix string) string

	namingWG       sync.WaitGroup
	mu             sync.Mutex
	rateBuckets    map[string]*rateBucket
	spawnLocks     map[string]*sync.Mutex
	penLocks       map[string]*sync.Mutex
	budgetBlocked  map[string]map[string]bool
	budgetNoticeAt map[string]int
	busyNotices    map[string]*busyRoomNotice
}

// New returns a crew service.
func New(store Store, sessions Sessions, opts ...Option) *Service {
	s := &Service{
		store:          store,
		sessions:       sessions,
		now:            func() time.Time { return time.Now().UTC() },
		newID:          randomCrewID,
		rateBuckets:    make(map[string]*rateBucket),
		spawnLocks:     make(map[string]*sync.Mutex),
		penLocks:       make(map[string]*sync.Mutex),
		budgetBlocked:  make(map[string]map[string]bool),
		budgetNoticeAt: make(map[string]int),
		busyNotices:    make(map[string]*busyRoomNotice),
	}
	for _, opt := range opts {
		if opt != nil {
			opt(s)
		}
	}
	return s
}

func randomCrewID(prefix string) string {
	var raw [8]byte
	_, _ = rand.Read(raw[:])
	return prefix + "-" + hex.EncodeToString(raw[:])
}

// VerifyApprovalSecret checks candidate against the daemon's in-memory per-launch
// desktop approval secret in constant time. Always returns false when the daemon
// was started without a secret (e.g., headless CLI or adopted daemon).
func (s *Service) VerifyApprovalSecret(candidate string) bool {
	if s.approvalSecret == "" || candidate == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(s.approvalSecret), []byte(candidate)) == 1
}

// HasApprovalSecret reports whether this daemon received a desktop approval secret.
func (s *Service) HasApprovalSecret() bool {
	return s.approvalSecret != ""
}

func (s *Service) seatSpawnLock(jobID, memberID string) *sync.Mutex {
	return s.keyedLock(s.spawnLocks, jobID+"\x00"+memberID)
}

func (s *Service) jobPenLock(jobID string) *sync.Mutex {
	return s.keyedLock(s.penLocks, jobID)
}

func (s *Service) keyedLock(locks map[string]*sync.Mutex, key string) *sync.Mutex {
	s.mu.Lock()
	defer s.mu.Unlock()
	lk, ok := locks[key]
	if !ok {
		lk = &sync.Mutex{}
		locks[key] = lk
	}
	return lk
}

// cleanupJobRuntimeState removes closed-job rate buckets and spawn locks so
// long-lived daemons do not retain per-job map entries forever.
func (s *Service) cleanupJobRuntimeState(jobID string) {
	prefix := jobID + "\x00"
	s.mu.Lock()
	defer s.mu.Unlock()
	for k := range s.rateBuckets {
		if strings.HasPrefix(k, prefix) {
			delete(s.rateBuckets, k)
		}
	}
	for k := range s.spawnLocks {
		if strings.HasPrefix(k, prefix) {
			delete(s.spawnLocks, k)
		}
	}
	for k := range s.busyNotices {
		if strings.HasPrefix(k, prefix) {
			delete(s.busyNotices, k)
		}
	}
	delete(s.penLocks, jobID)
	delete(s.budgetBlocked, jobID)
	delete(s.budgetNoticeAt, jobID)
}

func (s *Service) recordBudgetBlocked(jobID, memberID string) {
	if jobID == "" || memberID == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	set, ok := s.budgetBlocked[jobID]
	if !ok {
		set = make(map[string]bool)
		s.budgetBlocked[jobID] = set
	}
	set[memberID] = true
}

func (s *Service) shouldEmitBudgetNotice(jobID string, budget int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.budgetNoticeAt[jobID] == budget {
		return false
	}
	s.budgetNoticeAt[jobID] = budget
	return true
}

func (s *Service) budgetBlockedMembers(jobID string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Sorted(maps.Keys(s.budgetBlocked[jobID]))
}

func (s *Service) clearBudgetBlocked(jobID string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	set := s.budgetBlocked[jobID]
	delete(s.budgetBlocked, jobID)
	delete(s.budgetNoticeAt, jobID)
	return slices.Sorted(maps.Keys(set))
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
	jobs, err := s.store.ListCrewJobs(ctx, projectID)
	if err != nil {
		return nil, err
	}
	seatedOpen := make(map[string]bool)
	for _, job := range jobs {
		if !domain.IsOpenCrewJob(job.Phase) {
			continue
		}
		for _, seat := range job.Seats {
			if seat.SessionID != "" || !seat.Standby {
				seatedOpen[seat.MemberID] = true
			}
		}
	}
	if len(seatedOpen) > 0 {
		existing, err := s.List(ctx, projectID)
		if err != nil {
			return nil, err
		}
		normalized := domain.NormalizeCrew(crew)
		for _, oldMember := range existing {
			if !seatedOpen[oldMember.ID] {
				continue
			}
			nextMember, kept := domain.CrewMemberByID(normalized, oldMember.ID)
			if !kept {
				return nil, apierr.Conflict("CREW_OPEN_JOB_CONFLICT", fmt.Sprintf("Cannot remove member %q while an open crew job has it seated", oldMember.Name), nil)
			}
			if nextMember.Access != oldMember.Access {
				return nil, apierr.Conflict("CREW_OPEN_JOB_CONFLICT", fmt.Sprintf("Cannot change access for member %q while an open crew job has it seated", oldMember.Name), nil)
			}
		}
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
		AgentConfig:         ports.AgentConfig{Model: member.Model, Effort: member.Effort},
		EffortOverride:      member.Effort != "",
		RequestedMode:       domain.SessionModeChat,
		Prompt:              strings.TrimSpace(prompt),
		DisplayName:         member.Name,
		DisplayNameExplicit: true,
		CrewMemberID:        member.ID,
		ReadOnly:            member.Access == domain.CrewAccessReads,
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
