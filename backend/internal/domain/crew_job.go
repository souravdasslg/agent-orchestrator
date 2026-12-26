// Fork addition (Crew). Jobs, room messages, tasks, and job seats.
package domain

import (
	"cmp"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
)

// ErrCrewJobNotAwaitingApproval indicates a concurrent or stale approval attempt.
var ErrCrewJobNotAwaitingApproval = errors.New("crew job is not awaiting approval")

// ErrCrewJobPlanSettled refuses a plan for a job that was approved or closed meanwhile.
var ErrCrewJobPlanSettled = errors.New("crew job no longer takes a plan")

// Crew room and job limits (settled for Phase 3).
const (
	CrewDefaultAgentMsgBudget = 120
	CrewUserBudgetBump        = 50
	CrewBudgetWarnPercent     = 80
	CrewRateLimitPerMinute    = 6
	CrewRateLimitBurst        = 3
	CrewDuplicateWindow       = 60 * time.Second
	MaxCrewJobInputLength     = 10000
	MaxCrewJobTitleLength     = 80
	MaxCrewRoomMessageLength  = 10000
	MaxCrewPlanSteps          = 24
	MaxCrewTaskTitleLength    = 200
)

// CrewJobPhase tracks where a crew job stands in its forward-only lifecycle.
type CrewJobPhase string

// Crew job lifecycle phases.
const (
	CrewJobPhasePlanning         CrewJobPhase = "planning"
	CrewJobPhaseAwaitingApproval CrewJobPhase = "awaiting_approval"
	CrewJobPhaseRunning          CrewJobPhase = "running"
	CrewJobPhaseDone             CrewJobPhase = "done"
	CrewJobPhaseCancelled        CrewJobPhase = "cancelled"
)

// CrewLinkKind classifies a link found in a job request.
type CrewLinkKind string

// Supported crew link categories.
const (
	CrewLinkFigma  CrewLinkKind = "figma"
	CrewLinkGitHub CrewLinkKind = "github"
	CrewLinkOther  CrewLinkKind = "other"
)

// CrewLink is one URL extracted from a job's input text.
type CrewLink struct {
	URL  string       `json:"url"`
	Kind CrewLinkKind `json:"kind"`
}

// CrewPlan holds the Captain's submitted plan and the PM's brief.
type CrewPlan struct {
	Summary    string
	Steps      []string
	PMBrief    string
	ApprovedAt *time.Time
}

// CrewSeatState is the derived live state of one member on a job.
type CrewSeatState string

// Derived crew seat states.
const (
	CrewSeatIdle     CrewSeatState = "idle"
	CrewSeatWorking  CrewSeatState = "working"
	CrewSeatWaiting  CrewSeatState = "waiting"
	CrewSeatNeedsYou CrewSeatState = "needs_you"
	CrewSeatDone     CrewSeatState = "done"
	CrewSeatFailed   CrewSeatState = "failed"
)

// CrewSeatWaitKind names why a seat is waiting; the app renders localized copy.
type CrewSeatWaitKind string

// Structured wait reasons for crew seats.
const (
	CrewWaitApproval CrewSeatWaitKind = "approval"
	CrewWaitInput    CrewSeatWaitKind = "input"
	CrewWaitPen      CrewSeatWaitKind = "pen"
	CrewWaitStandby  CrewSeatWaitKind = "standby"
	CrewWaitStart    CrewSeatWaitKind = "start"
)

// CrewSeatWait is a structured waiting reason; never English prose from the engine.
type CrewSeatWait struct {
	Kind          CrewSeatWaitKind
	AfterMemberID string
}

// CrewPlanSplit names an opt-in parallel worktree proposed in the Captain's plan.
type CrewPlanSplit struct {
	MemberID     string `json:"memberId"`
	BranchSuffix string `json:"branchSuffix"`
}

// CrewPenQueueItem is one queued room delivery waiting for the shared-checkout pen.
type CrewPenQueueItem struct {
	ID       string `json:"id,omitempty"`
	MemberID string `json:"memberId"`
	Message  string `json:"message"`
}

// CrewJobSeat is one member's durable seat on a job.
type CrewJobSeat struct {
	JobID             string
	MemberID          string
	Position          int
	SessionID         SessionID
	Standby           bool
	CalledReason      string
	DoneNote          string
	CompletedAt       *time.Time
	SplitBranch       string
	SplitWorktreePath string
	SplitMerged       bool
	StoppedByPause    bool
	CreatedAt         time.Time
	// Derived at read time; never stored in SQLite.
	State            CrewSeatState
	Waiting          *CrewSeatWait
	Doing            string
	LastActivityAt   *time.Time
	Harness          AgentHarness
	ObservedModel    string
	ObservedEffort   string
	ConfiguredModel  string
	ConfiguredEffort string
}

// CrewTaskState is the state of a shared job task.
type CrewTaskState string

// Shared job task states.
const (
	CrewTaskPending    CrewTaskState = "pending"
	CrewTaskInProgress CrewTaskState = "in_progress"
	CrewTaskDone       CrewTaskState = "done"
)

// CrewTask is one item on a job's shared task list.
type CrewTask struct {
	ID         string
	JobID      string
	Position   int
	Title      string
	AssigneeID string
	State      CrewTaskState
	UpdatedAt  time.Time
}

// CrewAuthorKind names who authored a room message.
type CrewAuthorKind string

// Crew room author categories.
const (
	CrewAuthorMember CrewAuthorKind = "member"
	CrewAuthorUser   CrewAuthorKind = "user"
	CrewAuthorSystem CrewAuthorKind = "system"
)

// CrewMessageKind classifies a room message.
type CrewMessageKind string

// Crew room message kinds.
const (
	CrewMessagePost     CrewMessageKind = "post"
	CrewMessagePlan     CrewMessageKind = "plan"
	CrewMessageHandoff  CrewMessageKind = "handoff"
	CrewMessageTask     CrewMessageKind = "task"
	CrewMessageApproval CrewMessageKind = "approval"
)

// CrewRoomMessage is one ordered entry in a job's shared room.
type CrewRoomMessage struct {
	ID            string
	JobID         string
	Sequence      int64
	AuthorKind    CrewAuthorKind
	AuthorID      string
	Kind          CrewMessageKind
	Text          string
	Mentions      []string
	HandoffToID   string
	HandoffTaskID string
	CreatedAt     time.Time
}

// CrewRelayClientMessageID keys the relay of a room message to one member.
func CrewRelayClientMessageID(messageID, memberID string) string {
	return messageID + ":" + memberID
}

// CrewRelayMessageID returns the room message a CrewRelayClientMessageID was built from.
func CrewRelayMessageID(clientMessageID string) string {
	messageID, _, _ := strings.Cut(clientMessageID, ":")
	return messageID
}

// CrewJobTitleSource tracks where a job's current title came from.
type CrewJobTitleSource string

// Crew job title provenance values.
const (
	CrewJobTitlePending CrewJobTitleSource = "pending"
	CrewJobTitleInput   CrewJobTitleSource = "input"
	CrewJobTitleNamed   CrewJobTitleSource = "named"
	CrewJobTitleUser    CrewJobTitleSource = "user"
)

// CrewJob is one multiplayer crew job within a project.
type CrewJob struct {
	ID             string
	ProjectID      ProjectID
	Title          string
	TitleSource    CrewJobTitleSource
	InputText      string
	InputLinks     []CrewLink
	Phase          CrewJobPhase
	Branch         string
	OwnerSessionID SessionID
	Plan           *CrewPlan
	PlanSplits     []CrewPlanSplit
	Seats          []CrewJobSeat
	Tasks          []CrewTask
	Pen            string
	PenQueue       []CrewPenQueueItem
	PRURL          string
	PRNumber       int
	AgentMsgCount  int
	AgentMsgBudget int
	BudgetBlocked  []string
	LatestSequence int64
	ArchivedAt     *time.Time
	PausedAt       *time.Time
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// IsOpenCrewJob reports whether a job is still active (planning, awaiting approval, or running).
func IsOpenCrewJob(phase CrewJobPhase) bool {
	return phase == CrewJobPhasePlanning || phase == CrewJobPhaseAwaitingApproval || phase == CrewJobPhaseRunning
}

// CanArchiveCrewJob reports whether a job in phase may be archived (done or cancelled only).
func CanArchiveCrewJob(phase CrewJobPhase) bool {
	return phase == CrewJobPhaseDone || phase == CrewJobPhaseCancelled
}

// ValidateCrewJobTitle trims and validates a user-supplied crew job title (1-80 runes).
func ValidateCrewJobTitle(raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" || utf8.RuneCountInString(title) > MaxCrewJobTitleLength {
		return "", invalidCrew("Job title must be 1 to %d characters", MaxCrewJobTitleLength)
	}
	return title, nil
}

// SeatFor returns the seat for memberID on j, if present.
func (j CrewJob) SeatFor(memberID string) (CrewJobSeat, bool) {
	for _, seat := range j.Seats {
		if seat.MemberID == memberID {
			return seat, true
		}
	}
	return CrewJobSeat{}, false
}

// SplitBranchFor returns the branch the approved plan gives memberID's split
// worktree, or "" when the member has no split.
func (j CrewJob) SplitBranchFor(memberID string) string {
	for _, split := range j.PlanSplits {
		if suffix := strings.TrimSpace(split.BranchSuffix); split.MemberID == memberID && suffix != "" {
			return j.Branch + "-" + suffix
		}
	}
	return ""
}

// MemberSplitBranch returns the branch of memberID's split worktree: the one it
// started on, else the plan's, or "" when the member has no split.
func (j CrewJob) MemberSplitBranch(memberID string) string {
	seat, _ := j.SeatFor(memberID)
	return cmp.Or(seat.SplitBranch, j.SplitBranchFor(memberID))
}

// CanTransitionCrewJob reports whether moving from -> to is permitted.
// A job cannot skip approval (planning -> running) or reopen once done/cancelled.
func CanTransitionCrewJob(from, to CrewJobPhase) bool {
	switch from {
	case CrewJobPhasePlanning:
		return to == CrewJobPhaseAwaitingApproval || to == CrewJobPhaseCancelled
	case CrewJobPhaseAwaitingApproval:
		return to == CrewJobPhaseAwaitingApproval || to == CrewJobPhaseRunning || to == CrewJobPhaseCancelled
	case CrewJobPhaseRunning:
		return to == CrewJobPhaseDone || to == CrewJobPhaseCancelled
	default:
		return false
	}
}

var crewURLPattern = regexp.MustCompile(`https?://[^\s<>()]+`)

// ExtractCrewLinks extracts unique http(s) URLs in order and classifies their host.
func ExtractCrewLinks(text string) []CrewLink {
	matches := crewURLPattern.FindAllString(text, -1)
	seen := make(map[string]struct{}, len(matches))
	links := make([]CrewLink, 0, len(matches))
	for _, raw := range matches {
		cleaned := strings.TrimRight(raw, ".,;:!?\"'")
		if cleaned == "" {
			continue
		}
		if _, dup := seen[cleaned]; dup {
			continue
		}
		seen[cleaned] = struct{}{}
		links = append(links, CrewLink{URL: cleaned, Kind: classifyCrewLink(cleaned)})
	}
	return links
}

func classifyCrewLink(raw string) CrewLinkKind {
	parsed, err := url.Parse(raw)
	if err != nil {
		return CrewLinkOther
	}
	host := strings.ToLower(parsed.Hostname())
	switch {
	case host == "figma.com" || strings.HasSuffix(host, ".figma.com"):
		return CrewLinkFigma
	case host == "github.com" || strings.HasSuffix(host, ".github.com"):
		return CrewLinkGitHub
	default:
		return CrewLinkOther
	}
}

// CrewJobTitleFromInput derives a compact single-line job title from the request text.
func CrewJobTitleFromInput(text string) string {
	line := ""
	for part := range strings.Lines(text) {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			line = trimmed
			break
		}
	}
	withoutURLs := strings.TrimSpace(crewURLPattern.ReplaceAllString(line, ""))
	withoutURLs = strings.TrimRight(strings.TrimSpace(withoutURLs), ":- ")
	if withoutURLs != "" {
		line = withoutURLs
	}
	// Strip a trailing "Design:" or "Link:" label left behind after URL removal.
	for _, suffix := range []string{"Design", "Link", "URL"} {
		if trimmed, ok := strings.CutSuffix(line, suffix); ok && strings.HasSuffix(strings.TrimSpace(trimmed), ".") {
			line = strings.TrimSpace(trimmed)
		}
	}
	if line == "" {
		return "Crew job"
	}
	if utf8.RuneCountInString(line) > MaxCrewJobTitleLength {
		return string([]rune(line)[:MaxCrewJobTitleLength-1]) + "…"
	}
	return line
}

// CrewJobBranchFromTitle derives the job's single git branch name ("crew/<slug>").
func CrewJobBranchFromTitle(title string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(title) {
		if r < utf8.RuneSelf && (r >= 'a' && r <= 'z' || r >= '0' && r <= '9') {
			if dash && b.Len() > 0 {
				b.WriteByte('-')
			}
			b.WriteRune(r)
			dash = false
		} else {
			dash = true
		}
	}
	slug := b.String()
	if len(slug) > 40 {
		slug = strings.TrimRight(slug[:40], "-")
	}
	if slug == "" {
		slug = "job"
	}
	return "crew/" + slug
}

// ExtractCrewMentions finds @mentions in text by member name or id (any case),
// longest name first (supporting two-word names like "@Docs writer"), plus @all.
// Matches frontend lib/crew/crew-match.ts mentionsIn semantics.
func ExtractCrewMentions(text string, crew []CrewMember) (memberIDs []string, mentionAll bool) {
	lower := strings.ToLower(text)
	type candidate struct {
		token string
		id    string
	}
	candidates := make([]candidate, 0, len(crew)*2)
	for _, member := range crew {
		if name := strings.ToLower(strings.TrimSpace(member.Name)); name != "" {
			candidates = append(candidates, candidate{token: name, id: member.ID})
		}
		if id := strings.ToLower(strings.TrimSpace(member.ID)); id != "" {
			candidates = append(candidates, candidate{token: id, id: member.ID})
		}
	}
	slices.SortStableFunc(candidates, func(a, b candidate) int {
		if len(a.token) != len(b.token) {
			return len(b.token) - len(a.token)
		}
		return strings.Compare(a.token, b.token)
	})

	memberIDs = []string{}
	for idx := 0; idx < len(lower); idx++ {
		if lower[idx] != '@' {
			continue
		}
		if idx > 0 {
			prev, _ := utf8.DecodeLastRuneInString(lower[:idx])
			if !unicode.IsSpace(prev) {
				continue
			}
		}
		rest := lower[idx+1:]
		if strings.HasPrefix(rest, "all") && !continuesCrewMention(rest, 3) {
			mentionAll = true
			continue
		}
		for _, cand := range candidates {
			if strings.HasPrefix(rest, cand.token) && !continuesCrewMention(rest, len(cand.token)) {
				if !slices.Contains(memberIDs, cand.id) {
					memberIDs = append(memberIDs, cand.id)
				}
				break
			}
		}
	}
	return memberIDs, mentionAll
}

func continuesCrewMention(rest string, offset int) bool {
	if offset >= len(rest) {
		return false
	}
	r, _ := utf8.DecodeRuneInString(rest[offset:])
	return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '-'
}

// FormatStructuredCrewPlanMessage renders a structured plan with features, steps,
// requirements, and checks for the crew room and kickoff prompt.
func FormatStructuredCrewPlanMessage(plan StructuredPlan) string {
	var b strings.Builder
	b.WriteString(strings.TrimSpace(plan.Title))
	if why := strings.TrimSpace(plan.Why); why != "" {
		b.WriteString("\n\n")
		b.WriteString(why)
	}
	if len(plan.Features) > 0 {
		b.WriteString("\n\nFeatures:")
		for _, f := range plan.Features {
			fmt.Fprintf(&b, "\n- %s %s", f.Relation, f.FeatureID)
		}
	}
	if len(plan.Steps) > 0 {
		b.WriteString("\n\nSteps:")
		for i, st := range plan.Steps {
			owner := ""
			if st.Owner != "" {
				owner = " (" + st.Owner + ")"
			}
			fmt.Fprintf(&b, "\n%d. %s%s", i+1, st.Title, owner)
			if len(st.Requirements) > 0 {
				b.WriteString(" [" + strings.Join(st.Requirements, ", ") + "]")
			}
			for _, ck := range st.Checks {
				fmt.Fprintf(&b, "\n   - check: %s", ck.Text)
			}
		}
	}
	return b.String()
}

// FormatCrewPlanMessage formats a plan as the full room message body so the
// room renders self-contained plan messages without reading job fields.
func FormatCrewPlanMessage(plan CrewPlan) string {
	var b strings.Builder
	if brief := strings.TrimSpace(plan.PMBrief); brief != "" {
		b.WriteString(brief)
		b.WriteString("\n\n")
	}
	summary := strings.TrimSpace(plan.Summary)
	if summary == "" {
		summary = "Here's the plan:"
	}
	b.WriteString(summary)
	for i, step := range plan.Steps {
		if step = strings.TrimSpace(step); step != "" {
			fmt.Fprintf(&b, "\n%d. %s", i+1, step)
		}
	}
	return b.String()
}

// ValidateCrewPlan validates a Captain's plan submission.
func ValidateCrewPlan(plan CrewPlan) error {
	if strings.TrimSpace(plan.Summary) == "" && len(plan.Steps) == 0 {
		return invalidCrew("A plan needs a summary or at least one step")
	}
	if len(plan.Steps) > MaxCrewPlanSteps {
		return invalidCrew("A plan has at most %d steps", MaxCrewPlanSteps)
	}
	for i, step := range plan.Steps {
		if strings.TrimSpace(step) == "" {
			return invalidCrew("Plan step %d cannot be empty", i+1)
		}
	}
	return nil
}

// ValidateCrewTask validates a task before upsert.
func ValidateCrewTask(task CrewTask) error {
	title := strings.TrimSpace(task.Title)
	if title == "" || utf8.RuneCountInString(title) > MaxCrewTaskTitleLength {
		return invalidCrew("Task title must be 1 to %d characters", MaxCrewTaskTitleLength)
	}
	switch task.State {
	case CrewTaskPending, CrewTaskInProgress, CrewTaskDone:
		return nil
	default:
		return invalidCrew("Task has an unknown state %q", task.State)
	}
}

// ValidateCrewSeatWait validates a structured waiting reason (enum only, no prose).
func ValidateCrewSeatWait(w *CrewSeatWait) error {
	if w == nil {
		return nil
	}
	switch w.Kind {
	case CrewWaitApproval, CrewWaitInput, CrewWaitStandby, CrewWaitStart:
		return nil
	case CrewWaitPen:
		if strings.TrimSpace(w.AfterMemberID) == "" {
			return invalidCrew("A pen wait must name the member holding the pen")
		}
		return nil
	default:
		return invalidCrew("Unknown seat waiting kind %q", w.Kind)
	}
}
