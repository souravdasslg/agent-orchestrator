package planviz

import (
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// MaxRevisionsPerTurn is the upper bound on stored revisions per turn or crew job.
// Past this bound, the oldest middle revisions are dropped while the first and latest are kept.
const MaxRevisionsPerTurn = 200

// StepStatus is where a single plan step stands.
type StepStatus string

// Step statuses for individual plan steps.
const (
	StepPending    StepStatus = "pending"
	StepInProgress StepStatus = "in_progress"
	StepCompleted  StepStatus = "completed"
	StepDropped    StepStatus = "dropped"
)

// PlanSource names where a plan comes from.
type PlanSource string

// Plan source identifiers.
const (
	SourceSession     PlanSource = "session"
	SourceCrew        PlanSource = "crew"
	SourceClaudePlan  PlanSource = "claude_plan"
	SourceClaudeTasks PlanSource = "claude_tasks"
)

// PlanState is the high-level lifecycle state of a plan.
type PlanState string

// Plan lifecycle states.
const (
	StateWaiting  PlanState = "waiting"
	StateRunning  PlanState = "running"
	StateFinished PlanState = "finished"
	StateIdle     PlanState = "idle"
)

// StepSnapshot is one step recorded inside a revision.
type StepSnapshot struct {
	ID         string     `json:"id,omitempty"`
	Text       string     `json:"text"`
	Status     StepStatus `json:"status"`
	Worked     bool       `json:"worked,omitempty"`
	OwnerID    string     `json:"ownerId,omitempty"`
	OwnerName  string     `json:"ownerName,omitempty"`
	OwnerRole  string     `json:"ownerRole,omitempty"`
	Note       string     `json:"note,omitempty"`
	ActiveForm string     `json:"activeForm,omitempty"`
}

// Revision is one captured state of a plan at a point in time.
type Revision struct {
	Revision    int            `json:"revision"`
	RecordedAt  time.Time      `json:"recordedAt"`
	Explanation string         `json:"explanation,omitempty"`
	Steps       []StepSnapshot `json:"steps"`
}

// MemberFace is a compact crew member descriptor for avatar stacks, step owners, and handoffs.
type MemberFace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role string `json:"role,omitempty"`
	Look string `json:"look,omitempty"`
}

// PenHolder identifies which crew member currently holds the write pen.
type PenHolder struct {
	MemberFace
	Since *time.Time `json:"since,omitempty"`
}

// PlanHandoff marks a crew pen handoff between two adjacent steps.
type PlanHandoff struct {
	AfterStepIndex int        `json:"afterStepIndex"`
	From           MemberFace `json:"from"`
	To             MemberFace `json:"to"`
	At             time.Time  `json:"at"`
	Note           string     `json:"note,omitempty"`
}

// PlanStageItem is one checklist line inside a Claude Code plan file stage.
type PlanStageItem struct {
	Index    int    `json:"index"`
	Text     string `json:"text"`
	FullText string `json:"fullText"`
	Checked  bool   `json:"checked"`
	Next     bool   `json:"next,omitempty"`
}

// PlanStage is one heading lane in a Claude Code plan file.
type PlanStage struct {
	Title    string          `json:"title"`
	Subtitle string          `json:"subtitle,omitempty"`
	Done     int             `json:"done"`
	Total    int             `json:"total"`
	Items    []PlanStageItem `json:"items"`
}

// PlanEdge is a directed dependency edge (from blocks to) in a Claude Code task list.
type PlanEdge struct {
	FromID string `json:"fromId"`
	ToID   string `json:"toId"`
}

// RoomNote is the latest room message relevant to a crew plan's selected step.
type RoomNote struct {
	Author MemberFace `json:"author"`
	Text   string     `json:"text"`
	At     time.Time  `json:"at"`
}

// TimedStep is a step enriched with timing and revision lineage computed from revisions.
type TimedStep struct {
	Index             int         `json:"index"`
	TaskID            string      `json:"taskId,omitempty"`
	Text              string      `json:"text"`
	Status            StepStatus  `json:"status" enum:"pending,in_progress,completed,dropped"`
	Worked            bool        `json:"worked,omitempty"`
	Owner             *MemberFace `json:"owner,omitempty"`
	NextOwner         *MemberFace `json:"nextOwner,omitempty"`
	PenHolder         bool        `json:"penHolder,omitempty"`
	StandbyNote       string      `json:"standbyNote,omitempty"`
	Note              string      `json:"note,omitempty"`
	ActiveForm        string      `json:"activeForm,omitempty"`
	StartedAt         *time.Time  `json:"startedAt,omitempty"`
	EndedAt           *time.Time  `json:"endedAt,omitempty"`
	AddedAtRevision   int         `json:"addedAtRevision"`
	DroppedAtRevision int         `json:"droppedAtRevision,omitempty"`
	IsNew             bool        `json:"isNew,omitempty"`
	Dropped           bool        `json:"dropped,omitempty"`
}

// PlanSummary is one row returned by GET /api/v1/plans.
type PlanSummary struct {
	ID            string       `json:"id"`
	Source        PlanSource   `json:"source" enum:"session,crew,claude_plan,claude_tasks"`
	Title         string       `json:"title"`
	ProjectID     string       `json:"projectId,omitempty"`
	ProjectName   string       `json:"projectName,omitempty"`
	SessionID     string       `json:"sessionId,omitempty"`
	JobID         string       `json:"jobId,omitempty"`
	Member        *MemberFace  `json:"member,omitempty" description:"The crew member whose own plan this is. Set together with jobId on a member's session."`
	Harness       string       `json:"harness,omitempty"`
	FilePath      string       `json:"filePath,omitempty"`
	State         PlanState    `json:"state" enum:"waiting,running,finished,idle"`
	Current       string       `json:"current,omitempty"`
	Next          string       `json:"next,omitempty" description:"The first step that has not started."`
	Done          int          `json:"done"`
	Total         int          `json:"total"`
	StartedAt     *time.Time   `json:"startedAt,omitempty"`
	UpdatedAt     *time.Time   `json:"updatedAt,omitempty"`
	LastActiveAt  *time.Time   `json:"lastActiveAt,omitempty" description:"When an agent last worked on this plan. For a plan that is not running, when it stopped."`
	Faces         []MemberFace `json:"faces,omitempty"`
	Pen           *PenHolder   `json:"pen,omitempty"`
	StepStates    []StepStatus `json:"stepStates,omitempty"`
	ReadError     string       `json:"readError,omitempty"`
	Older         bool         `json:"older,omitempty"`
	Structured    bool         `json:"structured,omitempty"`
	PendingChange bool         `json:"pendingChange,omitempty"`
	FailedChecks  int          `json:"failedChecks,omitempty"`
	HasFailedGate bool         `json:"hasFailedGate,omitempty"`
	FailedStepID  string       `json:"failedStepId,omitempty"`
	FailedStepPos int          `json:"failedStepPos,omitempty"`
}

// PlanDetail is the full representation returned by GET /api/v1/plans/{planId}.
type PlanDetail struct {
	PlanSummary
	Explanation       string                  `json:"explanation,omitempty"`
	ProposalText      string                  `json:"proposalText,omitempty"`
	ApprovedAt        *time.Time              `json:"approvedAt,omitempty"`
	Steps             []TimedStep             `json:"steps,omitempty"`
	Handoffs          []PlanHandoff           `json:"handoffs,omitempty"`
	Stages            []PlanStage             `json:"stages,omitempty"`
	Edges             []PlanEdge              `json:"edges,omitempty"`
	GraphNote         string                  `json:"graphNote,omitempty"`
	RoomNote          *RoomNote               `json:"roomNote,omitempty"`
	Revision          int                     `json:"revision"`
	Revisions         []RevisionSummary       `json:"revisions,omitempty"`
	StructuredPlan    *domain.StructuredPlan  `json:"structuredPlan,omitempty"`
	PendingChangePlan *domain.StructuredPlan  `json:"pendingChangePlan,omitempty"`
	LatestReview      *store.PlanReviewRecord `json:"latestReview,omitempty"`
}

// RevisionSummary describes what changed in a single revision for the detail panel.
type RevisionSummary struct {
	Revision       int       `json:"revision"`
	RecordedAt     time.Time `json:"recordedAt"`
	StepCount      int       `json:"stepCount"`
	Added          int       `json:"added"`
	Dropped        int       `json:"dropped"`
	CompletedSteps []int     `json:"completedSteps,omitempty"`
}

// StepTimesResult is the output of StepTimes over an ordered list of revisions.
type StepTimesResult struct {
	Steps       []TimedStep       `json:"steps"`
	Revisions   []RevisionSummary `json:"revisions"`
	Explanation string            `json:"explanation,omitempty"`
	StartedAt   *time.Time        `json:"startedAt,omitempty"`
	UpdatedAt   *time.Time        `json:"updatedAt,omitempty"`
	Revision    int               `json:"revision"`
}
