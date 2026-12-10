package planviz

import "time"

// MaxRevisionsPerTurn is the upper bound on stored revisions per turn or crew job.
// Past this bound, the oldest middle revisions are dropped while the first and latest are kept.
const MaxRevisionsPerTurn = 200

// StepStatus is where a single plan step stands.
type StepStatus string

const (
	StepPending    StepStatus = "pending"
	StepInProgress StepStatus = "in_progress"
	StepCompleted  StepStatus = "completed"
	StepDropped    StepStatus = "dropped"
)

// PlanSource names where a plan comes from.
type PlanSource string

const (
	SourceSession     PlanSource = "session"
	SourceCrew        PlanSource = "crew"
	SourceClaudePlan  PlanSource = "claude_plan"
	SourceClaudeTasks PlanSource = "claude_tasks"
)

// PlanState is the high-level lifecycle state of a plan.
type PlanState string

const (
	StateWaiting  PlanState = "waiting"
	StateRunning  PlanState = "running"
	StateFinished PlanState = "finished"
	StateIdle     PlanState = "idle"
)

// StepSnapshot is one step recorded inside a revision.
type StepSnapshot struct {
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

// StepOwner identifies the crew member who owns a step.
type StepOwner struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role string `json:"role,omitempty"`
}

// TimedStep is a step enriched with timing and revision lineage computed from revisions.
type TimedStep struct {
	Index             int        `json:"index"`
	Text              string     `json:"text"`
	Status            StepStatus `json:"status"`
	Worked            bool       `json:"worked,omitempty"`
	Owner             *StepOwner `json:"owner,omitempty"`
	Note              string     `json:"note,omitempty"`
	ActiveForm        string     `json:"activeForm,omitempty"`
	StartedAt         *time.Time `json:"startedAt,omitempty"`
	EndedAt           *time.Time `json:"endedAt,omitempty"`
	AddedAtRevision   int        `json:"addedAtRevision"`
	DroppedAtRevision int        `json:"droppedAtRevision,omitempty"`
	IsNew             bool       `json:"isNew,omitempty"`
	Dropped           bool       `json:"dropped,omitempty"`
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
