package controllers

// Fork addition (Crew): request, response, and parameter DTOs for crew jobs,
// room messages, tasks, sidebar status, and PM records.

import "github.com/aoagents/agent-orchestrator/backend/internal/domain"

// CrewApprovalSecretHeader carries the desktop app's per-launch approval secret.
//
//nolint:gosec // HTTP header name, not a credential
const CrewApprovalSecretHeader = "X-AO-Crew-Approval-Secret"

// CrewJobIDParam identifies one crew job in path parameters.
type CrewJobIDParam struct {
	JobID string `path:"jobId" description:"Crew job id."`
}

// CrewRecordIDParam identifies one PM record in path parameters.
type CrewRecordIDParam struct {
	RecordID string `path:"recordId" description:"PM record id."`
}

// CrewStatusQuery lists project ids for batched sidebar status.
type CrewStatusQuery struct {
	ProjectIDs string `query:"projectIds" description:"Comma-separated project ids."`
}

// CrewRoomQuery fetches room messages strictly after a monotonic sequence.
type CrewRoomQuery struct {
	After int64 `query:"after" description:"Return only messages with sequence greater than this value."`
}

// CrewRecordsQuery filters PM records by kind and status.
type CrewRecordsQuery struct {
	Kind   string `query:"kind" enum:"decision,change,feature" description:"Optional record kind filter."`
	Status string `query:"status" description:"Optional record status filter."`
}

// CrewLinkView is one URL extracted from a job request.
type CrewLinkView struct {
	URL  string              `json:"url"`
	Kind domain.CrewLinkKind `json:"kind" enum:"figma,github,other"`
}

// CrewJobInputView is the user's request text and extracted links.
type CrewJobInputView struct {
	Text  string         `json:"text"`
	Links []CrewLinkView `json:"links"`
}

// CrewPlanView is the Captain's plan and PM brief for a job.
type CrewPlanView struct {
	Summary    string   `json:"summary"`
	Steps      []string `json:"steps"`
	PMBrief    string   `json:"pmBrief,omitempty"`
	ApprovedAt string   `json:"approvedAt,omitempty"`
}

// CrewSeatWaitingView is a structured waiting reason worded by the app.
type CrewSeatWaitingView struct {
	Kind          domain.CrewSeatWaitKind `json:"kind" enum:"approval,input,pen,standby,start"`
	AfterMemberID string                  `json:"afterMemberId,omitempty"`
}

// CrewSeatView is one member's derived live seat state on a job.
type CrewSeatView struct {
	MemberID         string               `json:"memberId"`
	SessionID        string               `json:"sessionId,omitempty"`
	State            domain.CrewSeatState `json:"state" enum:"idle,working,waiting,needs_you,done,failed"`
	Waiting          *CrewSeatWaitingView `json:"waiting,omitempty"`
	Doing            string               `json:"doing,omitempty"`
	Standby          bool                 `json:"standby,omitempty"`
	SplitBranch      string               `json:"splitBranch,omitempty"`
	LastActivityAt   string               `json:"lastActivityAt,omitempty"`
	Harness          domain.AgentHarness  `json:"harness,omitempty"`
	ObservedModel    string               `json:"observedModel,omitempty"`
	ObservedEffort   string               `json:"observedEffort,omitempty"`
	ConfiguredModel  string               `json:"configuredModel,omitempty"`
	ConfiguredEffort string               `json:"configuredEffort,omitempty"`
}

// CrewSplitView describes one opt-in parallel split worktree on a job.
type CrewSplitView struct {
	MemberID string `json:"memberId"`
	Branch   string `json:"branch"`
	Merged   bool   `json:"merged"`
}

// CrewTaskView is one item on a job's shared task list.
type CrewTaskView struct {
	ID         string               `json:"id"`
	JobID      string               `json:"jobId"`
	Title      string               `json:"title"`
	AssigneeID string               `json:"assigneeId,omitempty"`
	State      domain.CrewTaskState `json:"state" enum:"pending,in_progress,done"`
	UpdatedAt  string               `json:"updatedAt"`
}

// CrewPenQueueItemView is one queued writer delivery waiting for the pen.
type CrewPenQueueItemView struct {
	MemberID string `json:"memberId"`
}

// CrewJobView is one crew job with its plan, derived seats, and tasks.
type CrewJobView struct {
	ID             string                    `json:"id"`
	ProjectID      string                    `json:"projectId"`
	Title          string                    `json:"title"`
	TitleSource    domain.CrewJobTitleSource `json:"titleSource" enum:"pending,input,named,user"`
	Input          CrewJobInputView          `json:"input"`
	Phase          domain.CrewJobPhase       `json:"phase" enum:"planning,awaiting_approval,running,done,cancelled"`
	Plan           *CrewPlanView             `json:"plan,omitempty"`
	Seats          []CrewSeatView            `json:"seats"`
	Tasks          []CrewTaskView            `json:"tasks"`
	Branch         string                    `json:"branch"`
	OwnerSessionID string                    `json:"ownerSessionId,omitempty"`
	Pen            string                    `json:"pen,omitempty"`
	PenQueue       []CrewPenQueueItemView    `json:"penQueue,omitempty"`
	PRURL          string                    `json:"prUrl,omitempty"`
	PRNumber       int                       `json:"prNumber,omitempty"`
	Splits         []CrewSplitView           `json:"splits,omitempty"`
	AgentMsgCount  int                       `json:"agentMsgCount,omitempty"`
	AgentMsgBudget int                       `json:"agentMsgBudget,omitempty"`
	BudgetBlocked  []string                  `json:"budgetBlocked,omitempty"`
	LatestSequence int64                     `json:"latestSequence"`
	ArchivedAt     string                    `json:"archivedAt,omitempty"`
	PausedAt       string                    `json:"pausedAt,omitempty"`
	CreatedAt      string                    `json:"createdAt"`
	UpdatedAt      string                    `json:"updatedAt"`
}

// UpdateCrewJobRequest renames or archives/unarchives a crew job (user only).
type UpdateCrewJobRequest struct {
	Title    *string `json:"title,omitempty" maxLength:"80"`
	Archived *bool   `json:"archived,omitempty"`
}

// CrewJobsResponse lists a project's crew jobs newest first.
type CrewJobsResponse struct {
	Jobs []CrewJobView `json:"jobs"`
}

// CreateCrewJobRequest starts a new crew job from the user's request text and optional tagged member ids.
type CreateCrewJobRequest struct {
	Text     string   `json:"text" maxLength:"10000"`
	Mentions []string `json:"mentions,omitempty" maxItems:"24"`
}

// SubmitCrewPlanTaskRequest is one task proposed alongside a plan.
type SubmitCrewPlanTaskRequest struct {
	Title      string `json:"title" maxLength:"200"`
	AssigneeID string `json:"assigneeId,omitempty" maxLength:"64"`
}

// SubmitCrewPlanSplitRequest proposes an opt-in parallel worktree for one member.
type SubmitCrewPlanSplitRequest struct {
	MemberID     string `json:"memberId" maxLength:"64"`
	BranchSuffix string `json:"branchSuffix" maxLength:"64"`
}

// SubmitCrewPlanRequest submits the Captain's plan and moves the job to awaiting_approval.
type SubmitCrewPlanRequest struct {
	Summary string                       `json:"summary" maxLength:"2000"`
	Steps   []string                     `json:"steps" maxItems:"24"`
	PMBrief string                       `json:"pmBrief,omitempty" maxLength:"10000"`
	Seats   []string                     `json:"seats,omitempty" maxItems:"24"`
	Standby []string                     `json:"standby,omitempty" maxItems:"24"`
	Splits  []SubmitCrewPlanSplitRequest `json:"splits,omitempty" maxItems:"12"`
	Tasks   []SubmitCrewPlanTaskRequest  `json:"tasks,omitempty" maxItems:"24"`
}

// CrewSplitConflictView reports one split branch that conflicted on merge-back.
type CrewSplitConflictView struct {
	MemberID string   `json:"memberId"`
	Branch   string   `json:"branch"`
	Files    []string `json:"files"`
}

// MergeCrewSplitsResponse reports merged split branches and any conflicts.
type MergeCrewSplitsResponse struct {
	Merged    []string                `json:"merged"`
	Conflicts []CrewSplitConflictView `json:"conflicts,omitempty"`
}

// HandoffCrewPenRequest passes the shared-checkout pen to another writer.
type HandoffCrewPenRequest struct {
	ToMemberID string `json:"toMemberId" maxLength:"64"`
	TaskID     string `json:"taskId,omitempty" maxLength:"64"`
	Note       string `json:"note,omitempty" maxLength:"4000"`
}

// CallCrewMemberRequest brings a standby or new roster member onto a job.
type CallCrewMemberRequest struct {
	MemberID string `json:"memberId" maxLength:"64"`
	Note     string `json:"note,omitempty" maxLength:"4000"`
	Standby  bool   `json:"standby,omitempty"`
}

// OpenCrewJobPRRequest opens or records the job's single pull request from the job branch.
type OpenCrewJobPRRequest struct {
	Title string `json:"title,omitempty" maxLength:"300"`
	Body  string `json:"body,omitempty" maxLength:"65536"`
	Draft bool   `json:"draft,omitempty"`
	PRURL string `json:"prUrl,omitempty" maxLength:"2048"`
}

// FinishCrewJobRequest marks a member's seat or the whole job finished.
type FinishCrewJobRequest struct {
	Note string `json:"note,omitempty" maxLength:"4000"`
}

// CancelCrewJobRequest cancels an open job.
type CancelCrewJobRequest struct {
	Reason string `json:"reason,omitempty" maxLength:"1000"`
}

// CrewAuthorView identifies who posted a room message.
type CrewAuthorView struct {
	Kind     domain.CrewAuthorKind `json:"kind" enum:"member,user,system"`
	MemberID string                `json:"memberId,omitempty"`
}

// CrewHandoffView names a handoff's target member and optional task.
type CrewHandoffView struct {
	ToID   string `json:"toId"`
	TaskID string `json:"taskId,omitempty"`
}

// CrewRoomMessageView is one message in a job's shared room.
type CrewRoomMessageView struct {
	ID         string                 `json:"id"`
	JobID      string                 `json:"jobId"`
	Sequence   int64                  `json:"sequence"`
	CreatedAt  string                 `json:"createdAt"`
	Author     CrewAuthorView         `json:"author"`
	Kind       domain.CrewMessageKind `json:"kind" enum:"post,plan,handoff,task,approval"`
	Text       string                 `json:"text"`
	Mentions   []string               `json:"mentions"`
	Handoff    *CrewHandoffView       `json:"handoff,omitempty"`
	Suppressed bool                   `json:"suppressed,omitempty"`
}

// CrewRoomResponse lists a job's room messages oldest first.
type CrewRoomResponse struct {
	Messages []CrewRoomMessageView `json:"messages"`
}

// PostCrewRoomRequest posts one message into a job's room.
type PostCrewRoomRequest struct {
	Text       string                 `json:"text" maxLength:"10000"`
	Mentions   []string               `json:"mentions,omitempty" maxItems:"24"`
	MentionAll bool                   `json:"mentionAll,omitempty"`
	Kind       domain.CrewMessageKind `json:"kind,omitempty" enum:"post,plan,handoff,task"`
	// ClientMessageID makes a resend return the first post instead of posting twice.
	ClientMessageID string `json:"clientMessageId,omitempty" maxLength:"128"`
}

// UpsertCrewTaskRequest creates or updates a shared job task.
type UpsertCrewTaskRequest struct {
	ID         string               `json:"id,omitempty" maxLength:"64"`
	Title      string               `json:"title,omitempty" maxLength:"200"`
	AssigneeID *string              `json:"assigneeId,omitempty" maxLength:"64" description:"Omit to keep the assignee; send an empty string to remove it."`
	State      domain.CrewTaskState `json:"state,omitempty" enum:"pending,in_progress,done"`
}

// CrewStatusMemberView is one avatar on the sidebar Crew line.
type CrewStatusMemberView struct {
	MemberID string `json:"memberId"`
	Look     string `json:"look"`
	Name     string `json:"name"`
}

// CrewProjectStatusView is the sidebar status summary for one project.
type CrewProjectStatusView struct {
	ProjectID     string                 `json:"projectId"`
	Working       int                    `json:"working"`
	WaitingForYou bool                   `json:"waitingForYou"`
	OpenJobs      int                    `json:"openJobs"`
	Members       []CrewStatusMemberView `json:"members"`
}

// CrewStatusResponse returns sidebar statuses for all requested projects.
type CrewStatusResponse struct {
	Statuses []CrewProjectStatusView `json:"statuses"`
}

// CrewSessionSeatResponse resolves which crew job and member a session belongs to.
type CrewSessionSeatResponse struct {
	ProjectID string `json:"projectId"`
	JobID     string `json:"jobId"`
	MemberID  string `json:"memberId"`
}

// CrewRecordView is one durable PM decision (D-n), change (C-n), or feature (F-n).
type CrewRecordView struct {
	ID              string                `json:"id"`
	ProjectID       string                `json:"projectId"`
	Kind            domain.CrewRecordKind `json:"kind" enum:"decision,change,feature"`
	Number          int                   `json:"number"`
	Code            string                `json:"code"`
	Title           string                `json:"title"`
	Status          string                `json:"status"`
	Body            string                `json:"body,omitempty"`
	Rationale       string                `json:"rationale,omitempty"`
	Rejected        []string              `json:"rejected"`
	DoneWhen        []string              `json:"doneWhen"`
	DecidedBy       domain.CrewDecidedBy  `json:"decidedBy,omitempty" enum:"user,crew"`
	SourceMessageID string                `json:"sourceMessageId,omitempty"`
	JobID           string                `json:"jobId,omitempty"`
	PRURL           string                `json:"prUrl,omitempty"`
	FeatureRefs     []string              `json:"featureRefs"`
	SupersededBy    string                `json:"supersededBy,omitempty"`
	CreatedAt       string                `json:"createdAt"`
	UpdatedAt       string                `json:"updatedAt"`
}

// CrewRecordsResponse lists PM records for a project.
type CrewRecordsResponse struct {
	Records []CrewRecordView `json:"records"`
}

// CreateCrewRecordRequest creates a D-n, C-n, or F-n PM record.
type CreateCrewRecordRequest struct {
	Kind            domain.CrewRecordKind `json:"kind" enum:"decision,change,feature"`
	Title           string                `json:"title" maxLength:"200"`
	Status          string                `json:"status,omitempty" maxLength:"32"`
	Body            string                `json:"body,omitempty" maxLength:"20000"`
	Rationale       string                `json:"rationale,omitempty" maxLength:"4000"`
	Rejected        []string              `json:"rejected,omitempty" maxItems:"12"`
	DoneWhen        []string              `json:"doneWhen,omitempty" maxItems:"24"`
	DecidedBy       domain.CrewDecidedBy  `json:"decidedBy,omitempty" enum:"user,crew"`
	SourceMessageID string                `json:"sourceMessageId,omitempty" maxLength:"64"`
	JobID           string                `json:"jobId,omitempty" maxLength:"64"`
	PRURL           string                `json:"prUrl,omitempty" maxLength:"500"`
	FeatureRefs     []string              `json:"featureRefs,omitempty" maxItems:"24"`
}

// UpdateCrewRecordRequest updates fields of an existing PM record.
type UpdateCrewRecordRequest struct {
	Title           *string               `json:"title,omitempty" maxLength:"200"`
	Status          *string               `json:"status,omitempty" maxLength:"32"`
	Body            *string               `json:"body,omitempty" maxLength:"20000"`
	Rationale       *string               `json:"rationale,omitempty" maxLength:"4000"`
	Rejected        []string              `json:"rejected,omitempty" maxItems:"12"`
	DoneWhen        []string              `json:"doneWhen,omitempty" maxItems:"24"`
	DecidedBy       *domain.CrewDecidedBy `json:"decidedBy,omitempty" enum:"user,crew"`
	SourceMessageID *string               `json:"sourceMessageId,omitempty" maxLength:"64"`
	PRURL           *string               `json:"prUrl,omitempty" maxLength:"500"`
	FeatureRefs     []string              `json:"featureRefs,omitempty" maxItems:"24"`
	SupersededBy    *string               `json:"supersededBy,omitempty" maxLength:"64"`
}

// ExportCrewRecordsResponse lists repo-relative files written by an explicit export.
type ExportCrewRecordsResponse struct {
	Files []string `json:"files"`
}
