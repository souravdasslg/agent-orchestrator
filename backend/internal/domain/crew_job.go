// Fork addition (Crew). Jobs, room messages, tasks, and job seats.
package domain

import "time"

// CrewJobPhase tracks where a crew job stands in its forward-only lifecycle.
type CrewJobPhase string

const (
	CrewJobPhasePlanning         CrewJobPhase = "planning"
	CrewJobPhaseAwaitingApproval CrewJobPhase = "awaiting_approval"
	CrewJobPhaseRunning          CrewJobPhase = "running"
	CrewJobPhaseDone             CrewJobPhase = "done"
	CrewJobPhaseCancelled        CrewJobPhase = "cancelled"
)

// CrewLinkKind classifies a link found in a job request.
type CrewLinkKind string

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

// CrewJobSeat is one member's durable seat on a job.
type CrewJobSeat struct {
	JobID        string
	MemberID     string
	Position     int
	SessionID    SessionID
	Standby      bool
	CalledReason string
	DoneNote     string
	CompletedAt  *time.Time
	CreatedAt    time.Time
	// Derived at read time; never stored in SQLite.
	State   CrewSeatState
	Waiting *CrewSeatWait
	Doing   string
}

// CrewTaskState is the state of a shared job task.
type CrewTaskState string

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

const (
	CrewAuthorMember CrewAuthorKind = "member"
	CrewAuthorUser   CrewAuthorKind = "user"
	CrewAuthorSystem CrewAuthorKind = "system"
)

// CrewMessageKind classifies a room message.
type CrewMessageKind string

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

// CrewJob is one multiplayer crew job within a project.
type CrewJob struct {
	ID             string
	ProjectID      ProjectID
	Title          string
	InputText      string
	InputLinks     []CrewLink
	Phase          CrewJobPhase
	Branch         string
	Plan           *CrewPlan
	Seats          []CrewJobSeat
	Tasks          []CrewTask
	Pen            string
	AgentMsgCount  int
	AgentMsgBudget int
	LatestSequence int64
	CreatedAt      time.Time
	UpdatedAt      time.Time
}
