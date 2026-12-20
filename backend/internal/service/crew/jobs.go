// Fork addition (Crew). Job lifecycle: create, plan, user-only approve, kickoff,
// task updates, done, cancel, and batched sidebar project status.
package crew

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// ProjectStatusMember is one member avatar shown on the sidebar Crew line.
type ProjectStatusMember struct {
	MemberID string
	Look     string
	Name     string
}

// ProjectStatus is the sidebar status summary for one project.
type ProjectStatus struct {
	ProjectID     domain.ProjectID
	Working       int
	WaitingForYou bool
	OpenJobs      int
	Members       []ProjectStatusMember
}

// PlanInput is the Captain's submitted plan for a job.
type PlanInput struct {
	Summary       string
	Steps         []string
	PMBrief       string
	Seats         []string
	Standby       []string
	Splits        []domain.CrewPlanSplit
	Tasks         []PlanTaskInput
	CallerSession domain.SessionID
}

// PlanTaskInput is one initial task proposed with a plan.
type PlanTaskInput struct {
	Title      string
	AssigneeID string
}

// TaskInput creates or updates one shared task on a job.
type TaskInput struct {
	ID         string
	Title      string
	AssigneeID string
	State      domain.CrewTaskState
}

// UpdateJobInput carries user-initiated job rename and/or archive changes.
type UpdateJobInput struct {
	Title    *string
	Archived *bool
}

// CreateJob creates a new crew job in planning phase, spawns the Captain (and PM
// if present on the project's crew), and posts the user's request into the room.
func (s *Service) CreateJob(ctx context.Context, projectID domain.ProjectID, text string, mentions ...string) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return domain.CrewJob{}, apierr.Invalid("CREW_JOB_INPUT_REQUIRED", "A crew job needs a request", nil)
	}
	if utf8.RuneCountInString(text) > domain.MaxCrewJobInputLength {
		return domain.CrewJob{}, apierr.Invalid("CREW_JOB_INPUT_TOO_LONG", fmt.Sprintf("Request must be %d characters or fewer", domain.MaxCrewJobInputLength), nil)
	}
	now := s.now()
	title := domain.CrewJobTitleFromInput(text)
	branch := domain.CrewJobBranchFromTitle(title)
	links := domain.ExtractCrewLinks(text)

	// Seat Captain first, plus PM if PM is on the project's crew (settled decision),
	// followed by user-tagged members (explicit ids + typed @names), then any
	// remaining roster members pre-selected by `callWhen` links/words.
	seats := []domain.CrewJobSeat{
		{MemberID: domain.CrewCaptainID, Position: 0, CreatedAt: now},
	}
	seated := map[string]bool{domain.CrewCaptainID: true}
	hasPM := false
	if _, ok := domain.CrewMemberByID(crew, "pm"); ok {
		hasPM = true
		seated["pm"] = true
		seats = append(seats, domain.CrewJobSeat{MemberID: "pm", Position: len(seats), CreatedAt: now})
	}

	resolvedMentions := make([]string, 0, len(mentions))
	var taggedNames []string
	addTagged := func(memberID string) {
		member, ok := domain.CrewMemberByID(crew, strings.TrimSpace(memberID))
		if !ok {
			return
		}
		if !slices.Contains(resolvedMentions, member.ID) {
			resolvedMentions = append(resolvedMentions, member.ID)
		}
		if seated[member.ID] {
			return
		}
		seated[member.ID] = true
		seats = append(seats, domain.CrewJobSeat{
			MemberID:     member.ID,
			Position:     len(seats),
			Standby:      false,
			CalledReason: "tagged",
			CreatedAt:    now,
		})
		taggedNames = append(taggedNames, member.Name)
	}
	for _, id := range mentions {
		addTagged(id)
	}
	textMentionIDs, mentionAll := domain.ExtractCrewMentions(text, crew)
	if mentionAll {
		for _, m := range crew {
			addTagged(m.ID)
		}
	}
	for _, id := range textMentionIDs {
		addTagged(id)
	}

	calls := domain.CrewCallsFor(text, crew)
	var preselectedNames []string
	for _, call := range calls {
		if seated[call.Member.ID] {
			continue
		}
		seated[call.Member.ID] = true
		reason := call.Hint
		if call.Link != nil {
			reason = string(call.Link.Kind) + ": " + call.Hint
		}
		seats = append(seats, domain.CrewJobSeat{
			MemberID:     call.Member.ID,
			Position:     len(seats),
			CalledReason: reason,
			CreatedAt:    now,
		})
		preselectedNames = append(preselectedNames, fmt.Sprintf("%s (%s)", call.Member.Name, reason))
	}

	titleSource := domain.CrewJobTitleInput
	if s.namer != nil {
		titleSource = domain.CrewJobTitlePending
	}
	job := domain.CrewJob{
		ID:             s.newID("job"),
		ProjectID:      projectID,
		Title:          title,
		TitleSource:    titleSource,
		InputText:      text,
		InputLinks:     links,
		Phase:          domain.CrewJobPhasePlanning,
		Branch:         branch,
		Seats:          seats,
		AgentMsgBudget: domain.CrewDefaultAgentMsgBudget,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := s.store.CreateCrewJob(ctx, job); err != nil {
		return domain.CrewJob{}, err
	}

	// Record the user's opening request as message #1 in the room.
	if _, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: domain.CrewAuthorUser,
		Kind:       domain.CrewMessagePost,
		Text:       text,
		Mentions:   resolvedMentions,
		CreatedAt:  now,
	}, 0, 0); err != nil {
		return domain.CrewJob{}, err
	}

	// Spawn Captain and PM (when present on the crew).
	taggedNote := ""
	if len(taggedNames) > 0 {
		taggedNote = "\n\nTagged by the user: " + strings.Join(taggedNames, ", ") + "."
	}
	preselectedNote := ""
	if len(preselectedNames) > 0 {
		preselectedNote = "\n\nPre-selected from the request's links/keywords: " + strings.Join(preselectedNames, ", ") + "."
	}
	captainPrompt := fmt.Sprintf("New crew job %q (id: %s).\n\nUser request:\n%s%s%s\n\nWork with the PM on the brief, then submit your plan with `ao crew plan` and wait for the user's explicit approval.", job.Title, job.ID, text, taggedNote, preselectedNote)
	if err := s.spawnJobMember(ctx, projectID, job.ID, crew, domain.CrewCaptainID, 0, captainPrompt); err != nil {
		return domain.CrewJob{}, err
	}
	if hasPM {
		pmPrompt := fmt.Sprintf("New crew job %q (id: %s).\n\nUser request:\n%s\n\nPost a short brief in the crew room (`ao crew say \"@Captain ...\"`) covering the problem, scope, done-when checks, and any clashes with existing decisions.", job.Title, job.ID, text)
		if err := s.spawnJobMember(ctx, projectID, job.ID, crew, "pm", 1, pmPrompt); err != nil {
			return domain.CrewJob{}, err
		}
	}

	created, err := s.GetJob(ctx, projectID, job.ID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if s.namer != nil {
		captainSessionID := created.OwnerSessionID
		if seat, ok := created.SeatFor(domain.CrewCaptainID); ok && seat.SessionID != "" {
			captainSessionID = seat.SessionID
		}
		s.startJobNaming(created.ID, text, title, captainSessionID)
	}
	return created, nil
}

// ListJobs returns a project's crew jobs newest first with derived live seat states.
func (s *Service) ListJobs(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewJob, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return nil, err
	}
	jobs, err := s.store.ListCrewJobs(ctx, projectID)
	if err != nil {
		return nil, err
	}
	s.hydrateDerivedJobs(ctx, projectID, jobs)
	return jobs, nil
}

// GetJob returns one crew job with derived live seat states.
func (s *Service) GetJob(ctx context.Context, projectID domain.ProjectID, jobID string) (domain.CrewJob, error) {
	if _, err := s.project(ctx, projectID); err != nil {
		return domain.CrewJob{}, err
	}
	job, found, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !found || job.ProjectID != projectID {
		return domain.CrewJob{}, apierr.NotFound("CREW_JOB_NOT_FOUND", fmt.Sprintf("Unknown crew job %q", jobID))
	}
	s.hydrateDerivedJobSeats(ctx, &job)
	return job, nil
}

// UpdateJob renames and/or archives/unarchives a crew job (user only).
func (s *Service) UpdateJob(ctx context.Context, projectID domain.ProjectID, jobID string, input UpdateJobInput) (domain.CrewJob, error) {
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	var nextTitle string
	if input.Title != nil {
		validated, valErr := domain.ValidateCrewJobTitle(*input.Title)
		if valErr != nil {
			var invalid *domain.CrewError
			if errors.As(valErr, &invalid) {
				return domain.CrewJob{}, apierr.Invalid("CREW_JOB_TITLE_INVALID", invalid.Reason, nil)
			}
			return domain.CrewJob{}, apierr.Invalid("CREW_JOB_TITLE_INVALID", valErr.Error(), nil)
		}
		nextTitle = validated
	}
	if input.Archived != nil && *input.Archived && !domain.CanArchiveCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_OPEN", "Only done or cancelled crew jobs can be archived", map[string]any{"phase": string(job.Phase)})
	}
	now := s.now()
	var titlePtr *string
	if input.Title != nil {
		titlePtr = &nextTitle
	}
	var archivedAt *time.Time
	updateArchived := input.Archived != nil
	if updateArchived && *input.Archived {
		t := now
		archivedAt = &t
	}
	if err := s.store.UpdateCrewJob(ctx, job.ID, titlePtr, domain.CrewJobTitleUser, updateArchived, archivedAt, now); err != nil {
		return domain.CrewJob{}, err
	}
	return s.GetJob(ctx, projectID, job.ID)
}

// ProjectStatuses returns sidebar status summaries for the requested local projects.
func (s *Service) ProjectStatuses(ctx context.Context, projectIDs []domain.ProjectID) ([]ProjectStatus, error) {
	out := make([]ProjectStatus, 0, len(projectIDs))
	for _, projectID := range projectIDs {
		if projectID == "" {
			continue
		}
		saved, err := s.store.CrewMembers(ctx, projectID)
		if err != nil {
			return nil, err
		}
		crew := domain.CrewOrDefaults(saved)
		byID := make(map[string]domain.CrewMember, len(crew))
		for _, m := range crew {
			byID[m.ID] = m
		}
		jobs, err := s.store.ListCrewJobs(ctx, projectID)
		if err != nil {
			return nil, err
		}
		var openJobs []domain.CrewJob
		for _, job := range jobs {
			if domain.IsOpenCrewJob(job.Phase) {
				openJobs = append(openJobs, job)
			}
		}
		s.hydrateDerivedJobs(ctx, projectID, openJobs)
		status := ProjectStatus{ProjectID: projectID, Members: []ProjectStatusMember{}}
		seenMembers := make(map[string]bool)
		for i := range openJobs {
			status.OpenJobs++
			if openJobs[i].Phase == domain.CrewJobPhaseAwaitingApproval {
				status.WaitingForYou = true
			}
			for _, seat := range openJobs[i].Seats {
				if seat.State == domain.CrewSeatWorking {
					status.Working++
				}
				if seat.State == domain.CrewSeatNeedsYou {
					status.WaitingForYou = true
				}
				if !seat.Standby && !seenMembers[seat.MemberID] {
					if m, ok := byID[seat.MemberID]; ok {
						seenMembers[seat.MemberID] = true
						status.Members = append(status.Members, ProjectStatusMember{
							MemberID: m.ID,
							Look:     m.Look,
							Name:     m.Name,
						})
					}
				}
			}
		}
		// Keep Captain first when present.
		slices.SortStableFunc(status.Members, func(a, b ProjectStatusMember) int {
			if a.MemberID == domain.CrewCaptainID {
				return -1
			}
			if b.MemberID == domain.CrewCaptainID {
				return 1
			}
			return 0
		})
		out = append(out, status)
	}
	return out, nil
}

// SubmitPlan stores the Captain's plan, creates its tasks and planned seats,
// posts the self-contained numbered plan message, and moves the job to awaiting_approval.
// requireCaptainOrUser enforces that a session-authenticated caller holds the
// Captain seat on jobID; user callers (empty callerSession) are always allowed.
func (s *Service) requireCaptainOrUser(ctx context.Context, jobID string, callerSession domain.SessionID, msg string) error {
	if callerSession == "" {
		return nil
	}
	memberID, seatJobID, found, err := s.store.CrewSeatDetails(ctx, callerSession)
	if err != nil {
		return err
	}
	if !found || seatJobID != jobID || memberID != domain.CrewCaptainID {
		return apierr.Forbidden("CREW_CAPTAIN_ONLY", msg)
	}
	return nil
}

// SubmitPlan stores the Captain's plan, creates its tasks and planned seats,
// posts the self-contained numbered plan message, and moves the job to awaiting_approval.
type structuredCrewPlanReader interface {
	GetStructuredPlanByCrewJob(ctx context.Context, crewJobID string) (domain.StructuredPlan, bool, error)
}

func (s *Service) lookupStructuredPlan(ctx context.Context, jobID string) (domain.StructuredPlan, bool) {
	reader, ok := s.store.(structuredCrewPlanReader)
	if !ok {
		return domain.StructuredPlan{}, false
	}
	sp, found, err := reader.GetStructuredPlanByCrewJob(ctx, jobID)
	if err != nil || !found {
		return domain.StructuredPlan{}, false
	}
	return sp, true
}

// SubmitPlan implements the SubmitPlan operation.
func (s *Service) SubmitPlan(ctx context.Context, projectID domain.ProjectID, jobID string, input PlanInput) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.CanTransitionCrewJob(job.Phase, domain.CrewJobPhaseAwaitingApproval) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot submit a plan while job is %s", job.Phase), nil)
	}
	if err := s.requireCaptainOrUser(ctx, job.ID, input.CallerSession, "Only the Captain can submit a crew plan"); err != nil {
		return domain.CrewJob{}, err
	}

	structuredPlan, hasStructured := s.lookupStructuredPlan(ctx, job.ID)
	plan := domain.CrewPlan{
		Summary: strings.TrimSpace(input.Summary),
		Steps:   cleanStrings(input.Steps),
		PMBrief: strings.TrimSpace(input.PMBrief),
	}
	if hasStructured {
		if plan.Summary == "" {
			plan.Summary = structuredPlan.Title
		}
		if len(plan.Steps) == 0 {
			for _, st := range structuredPlan.Steps {
				plan.Steps = append(plan.Steps, st.Title)
			}
		}
	}
	var invalid *domain.CrewError
	if errors.As(domain.ValidateCrewPlan(plan), &invalid) {
		return domain.CrewJob{}, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
	}

	now := s.now()
	// Captain is position 0; PM (if seated) is position 1; plan-listed seats
	// follow in the Captain's exact plan order so kickoff gives the pen to the
	// first writer in the plan even if another writer was pre-selected earlier.
	nextPos := 1
	if _, hasPM := job.SeatFor("pm"); hasPM {
		nextPos = 2
	}
	var seats []domain.CrewJobSeat
	seenInPlan := map[string]bool{domain.CrewCaptainID: true, "pm": true}
	addSeat := func(ref string, standby bool) {
		m, ok := domain.FindCrewMember(crew, ref)
		if !ok || seenInPlan[m.ID] {
			return
		}
		seenInPlan[m.ID] = true
		pos := nextPos
		nextPos++
		seats = append(seats, domain.CrewJobSeat{
			JobID:     job.ID,
			MemberID:  m.ID,
			Position:  pos,
			Standby:   standby,
			CreatedAt: now,
		})
	}
	for _, ref := range input.Seats {
		addSeat(ref, false)
	}
	if hasStructured {
		for _, st := range structuredPlan.Steps {
			if st.Owner != "" {
				addSeat(st.Owner, false)
			}
		}
	}
	for _, ref := range input.Standby {
		addSeat(ref, true)
	}

	var tasks []domain.CrewTask
	if hasStructured && len(input.Tasks) == 0 {
		for i, st := range structuredPlan.Steps {
			assignee := ""
			if st.Owner != "" {
				if m, ok := domain.FindCrewMember(crew, st.Owner); ok {
					assignee = m.ID
				}
			}
			tasks = append(tasks, domain.CrewTask{
				ID:         st.ID,
				JobID:      job.ID,
				Position:   i,
				Title:      strings.TrimSpace(st.Title),
				AssigneeID: assignee,
				State:      domain.CrewTaskPending,
				UpdatedAt:  now,
			})
		}
	} else if len(input.Tasks) > 0 {
		for i, t := range input.Tasks {
			assignee := ""
			if t.AssigneeID != "" {
				if m, ok := domain.FindCrewMember(crew, t.AssigneeID); ok {
					assignee = m.ID
				}
			}
			tasks = append(tasks, domain.CrewTask{
				ID:         s.newID("task"),
				JobID:      job.ID,
				Position:   i,
				Title:      strings.TrimSpace(t.Title),
				AssigneeID: assignee,
				State:      domain.CrewTaskPending,
				UpdatedAt:  now,
			})
		}
	} else {
		for i, step := range plan.Steps {
			tasks = append(tasks, domain.CrewTask{
				ID:        s.newID("task"),
				JobID:     job.ID,
				Position:  i,
				Title:     step,
				State:     domain.CrewTaskPending,
				UpdatedAt: now,
			})
		}
	}
	for _, task := range tasks {
		if errors.As(domain.ValidateCrewTask(task), &invalid) {
			return domain.CrewJob{}, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
		}
	}

	if err := s.store.UpdateCrewJobPlan(ctx, job.ID, domain.CrewJobPhaseAwaitingApproval, plan, input.Splits, seats, tasks, now); err != nil {
		return domain.CrewJob{}, err
	}

	// Post the complete numbered plan message into the room (room draws messages only).
	planText := domain.FormatCrewPlanMessage(plan)
	if hasStructured {
		planText = domain.FormatStructuredCrewPlanMessage(structuredPlan)
	}
	if len(input.Splits) > 0 {
		var splitLines []string
		for _, sp := range input.Splits {
			splitLines = append(splitLines, fmt.Sprintf("- %s on `%s-%s`", sp.MemberID, job.Branch, sp.BranchSuffix))
		}
		planText += "\n\nParallel splits (covered by your Approve click):\n" + strings.Join(splitLines, "\n")
	}
	if _, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: domain.CrewAuthorMember,
		AuthorID:   domain.CrewCaptainID,
		Kind:       domain.CrewMessagePlan,
		Text:       planText,
		CreatedAt:  now,
	}, 0, 0); err != nil {
		return domain.CrewJob{}, err
	}

	return s.GetJob(ctx, projectID, job.ID)
}

// ApprovePlan transitions awaiting_approval -> running, posts the approval message,
// and kicks off active (non-standby) seated members. Caller MUST have already
// verified the desktop per-launch approval secret and non-session identity.
func (s *Service) ApprovePlan(ctx context.Context, projectID domain.ProjectID, jobID, providedSecret string) (domain.CrewJob, error) {
	if !s.VerifyApprovalSecret(providedSecret) {
		return domain.CrewJob{}, apierr.Forbidden("CREW_APPROVAL_USER_ONLY", "Only the desktop app can approve a crew plan; restart the app's daemon if it was adopted")
	}
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.CanTransitionCrewJob(job.Phase, domain.CrewJobPhaseRunning) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Job %q is %s, not awaiting approval", job.ID, job.Phase), nil)
	}
	now := s.now()
	if err := s.store.ApproveCrewJob(ctx, job.ID, now); err != nil {
		return domain.CrewJob{}, err
	}
	if s.structuredApprover != nil {
		if _, hasStructured := s.lookupStructuredPlan(ctx, job.ID); hasStructured {
			if err := s.structuredApprover(ctx, job.ID, providedSecret); err != nil {
				return domain.CrewJob{}, err
			}
		}
	}
	if _, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: domain.CrewAuthorUser,
		Kind:       domain.CrewMessageApproval,
		Text:       "Approved the plan.",
		CreatedAt:  now,
	}, 0, 0); err != nil {
		return domain.CrewJob{}, err
	}

	planBody := ""
	if sp, ok := s.lookupStructuredPlan(ctx, job.ID); ok {
		planBody = domain.FormatStructuredCrewPlanMessage(sp)
	} else if job.Plan != nil {
		planBody = domain.FormatCrewPlanMessage(*job.Plan)
	}
	kickoffNote := fmt.Sprintf("The user approved the plan for job %q (id: %s).\n\n%s\n\nCoordinate in the crew room with `ao crew say`.", job.Title, job.ID, planBody)

	// Assign the shared-checkout pen to the first active non-split writer in plan order.
	splitSet := make(map[string]bool, len(job.PlanSplits))
	for _, sp := range job.PlanSplits {
		splitSet[sp.MemberID] = true
	}
	if job.Pen == "" {
		for _, seat := range job.Seats {
			if seat.Standby || splitSet[seat.MemberID] {
				continue
			}
			if m, ok := domain.CrewMemberByID(crew, seat.MemberID); ok && m.Access == domain.CrewAccessWrites {
				job.Pen = m.ID
				_ = s.store.UpdateCrewJobPen(ctx, job.ID, m.ID, nil, now)
				break
			}
		}
	}

	// Spawn active non-standby seated members that don't yet have a session; wake already-live ones.
	for _, seat := range job.Seats {
		if seat.Standby {
			continue
		}
		if seat.SessionID == "" {
			if err := s.spawnJobMember(ctx, projectID, job.ID, crew, seat.MemberID, seat.Position, kickoffNote); err != nil {
				return domain.CrewJob{}, err
			}
		} else if s.relay != nil {
			_, _ = s.relay.RelaySessionChatTurn(ctx, seat.SessionID, kickoffNote, "", ports.MessageDeliveryOptions{
				SenderName:     "User",
				AuthoredByUser: true,
			})
		}
	}

	return s.GetJob(ctx, projectID, job.ID)
}

// UpsertTask creates or updates a shared task on an open job.
func (s *Service) UpsertTask(ctx context.Context, projectID domain.ProjectID, jobID string, input TaskInput) (domain.CrewTask, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewTask{}, err
	}
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewTask{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewTask{}, apierr.Conflict("CREW_JOB_CLOSED", "Job is closed", nil)
	}
	id := strings.TrimSpace(input.ID)
	if id == "" {
		id = s.newID("task")
	}
	assignee := ""
	if strings.TrimSpace(input.AssigneeID) != "" {
		if m, ok := domain.FindCrewMember(crew, input.AssigneeID); ok {
			assignee = m.ID
		} else {
			return domain.CrewTask{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", input.AssigneeID))
		}
	}
	state := input.State
	if state == "" {
		state = domain.CrewTaskPending
	}
	task := domain.CrewTask{
		ID:         id,
		JobID:      job.ID,
		Title:      strings.TrimSpace(input.Title),
		AssigneeID: assignee,
		State:      state,
		UpdatedAt:  s.now(),
	}
	var invalid *domain.CrewError
	if errors.As(domain.ValidateCrewTask(task), &invalid) {
		return domain.CrewTask{}, apierr.Invalid("CREW_INVALID", invalid.Reason, nil)
	}
	saved, err := s.store.UpsertCrewTask(ctx, task)
	if err != nil {
		return domain.CrewTask{}, err
	}
	return saved, nil
}

// FinishJob marks a member seat done (if called by a non-Captain member) or
// closes the entire job and terminates live sessions (if called by Captain or user).
func (s *Service) FinishJob(ctx context.Context, projectID domain.ProjectID, jobID string, callerSession domain.SessionID, note string) (domain.CrewJob, error) {
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Job is already closed", nil)
	}
	now := s.now()
	note = strings.TrimSpace(note)

	// Non-Captain member marks its own seat completed without closing the job.
	if callerSession != "" {
		memberID, seatJobID, found, err := s.store.CrewSeatDetails(ctx, callerSession)
		if err != nil {
			return domain.CrewJob{}, err
		}
		if found && seatJobID == job.ID && memberID != domain.CrewCaptainID {
			if seat, ok := job.SeatFor(memberID); ok {
				seat.CompletedAt = &now
				seat.DoneNote = note
				if err := s.store.UpsertCrewJobSeat(ctx, seat); err != nil {
					return domain.CrewJob{}, err
				}
			}
			if note != "" {
				_, _ = s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
					ID:         s.newID("msg"),
					JobID:      job.ID,
					AuthorKind: domain.CrewAuthorMember,
					AuthorID:   memberID,
					Kind:       domain.CrewMessagePost,
					Text:       note,
					CreatedAt:  now,
				}, 1, 0)
			}
			if crew, listErr := s.List(ctx, projectID); listErr == nil {
				s.releasePenAndDrain(ctx, projectID, job, crew, memberID)
			}
			return s.GetJob(ctx, projectID, job.ID)
		}
	}

	if !domain.CanTransitionCrewJob(job.Phase, domain.CrewJobPhaseDone) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot finish job while %s", job.Phase), nil)
	}
	if err := s.store.UpdateCrewJobPhase(ctx, job.ID, domain.CrewJobPhaseDone, now); err != nil {
		return domain.CrewJob{}, err
	}
	if note != "" {
		authorKind := domain.CrewAuthorUser
		authorID := ""
		if callerSession != "" {
			authorKind = domain.CrewAuthorMember
			authorID = domain.CrewCaptainID
		}
		_, _ = s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
			ID:         s.newID("msg"),
			JobID:      job.ID,
			AuthorKind: authorKind,
			AuthorID:   authorID,
			Kind:       domain.CrewMessagePost,
			Text:       note,
			CreatedAt:  now,
		}, 0, 0)
	}
	s.terminateJobSessions(ctx, job)
	return s.GetJob(ctx, projectID, job.ID)
}

// CancelJob cancels an open job and terminates all live member sessions.
func (s *Service) CancelJob(ctx context.Context, projectID domain.ProjectID, jobID, reason string) (domain.CrewJob, error) {
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.CanTransitionCrewJob(job.Phase, domain.CrewJobPhaseCancelled) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot cancel job while %s", job.Phase), nil)
	}
	now := s.now()
	if err := s.store.UpdateCrewJobPhase(ctx, job.ID, domain.CrewJobPhaseCancelled, now); err != nil {
		return domain.CrewJob{}, err
	}
	text := "Job cancelled."
	if r := strings.TrimSpace(reason); r != "" {
		text = "Job cancelled: " + r
	}
	_, _ = s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: domain.CrewAuthorSystem,
		Kind:       domain.CrewMessagePost,
		Text:       text,
		CreatedAt:  now,
	}, 0, 0)
	s.terminateJobSessions(ctx, job)
	return s.GetJob(ctx, projectID, job.ID)
}

// ResolveSessionJob looks up the project, job, and member bound to a session.
func (s *Service) ResolveSessionJob(ctx context.Context, sessionID domain.SessionID) (projectID domain.ProjectID, jobID, memberID string, found bool, err error) {
	memberID, jobID, ok, err := s.store.CrewSeatDetails(ctx, sessionID)
	if err != nil || !ok || jobID == "" {
		return "", "", "", false, err
	}
	job, exists, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil || !exists {
		return "", "", "", false, err
	}
	return job.ProjectID, job.ID, memberID, true, nil
}

func (s *Service) spawnJobMember(ctx context.Context, projectID domain.ProjectID, jobID string, crew []domain.CrewMember, memberID string, position int, prompt string) error {
	lk := s.seatSpawnLock(jobID, memberID)
	lk.Lock()
	defer lk.Unlock()

	var job domain.CrewJob
	if loaded, found, err := s.store.GetCrewJob(ctx, jobID); err == nil && found {
		job = loaded
		if seat, ok := job.SeatFor(memberID); ok && seat.SessionID != "" {
			return nil
		}
	}

	member, ok := domain.CrewMemberByID(crew, memberID)
	if !ok {
		return apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", memberID))
	}

	spawnCfg := ports.SpawnConfig{
		ProjectID:           projectID,
		Kind:                domain.KindWorker,
		Harness:             member.Harness,
		AgentConfig:         ports.AgentConfig{Model: member.Model},
		RequestedMode:       domain.SessionModeChat,
		Prompt:              strings.TrimSpace(prompt),
		DisplayName:         member.Name,
		DisplayNameExplicit: true,
		CrewMemberID:        member.ID,
		CrewJobID:           jobID,
		ReadOnly:            member.Access == domain.CrewAccessReads,
	}

	var splitBranch string
	for _, sp := range job.PlanSplits {
		if sp.MemberID == member.ID && strings.TrimSpace(sp.BranchSuffix) != "" {
			splitBranch = job.Branch + "-" + strings.TrimSpace(sp.BranchSuffix)
			break
		}
	}
	isOwner := false
	switch {
	case member.ID == domain.CrewCaptainID && job.OwnerSessionID == "":
		isOwner = true
		spawnCfg.Branch = job.Branch
	case splitBranch != "":
		spawnCfg.BaseBranch = job.Branch
		spawnCfg.Branch = splitBranch
	case job.OwnerSessionID != "":
		spawnCfg.JoinSession = job.OwnerSessionID
	}

	sess, _, _, err := s.sessions.Spawn(ctx, spawnCfg)
	if err != nil {
		return err
	}
	if isOwner {
		_ = s.store.UpdateCrewJobOwner(ctx, jobID, sess.ID, s.now())
	}
	seat := domain.CrewJobSeat{
		JobID:       jobID,
		MemberID:    member.ID,
		Position:    position,
		SessionID:   sess.ID,
		Standby:     false,
		SplitBranch: splitBranch,
		CreatedAt:   s.now(),
	}
	if splitBranch != "" {
		seat.SplitWorktreePath = sess.Metadata.WorkspacePath
	}
	return s.store.UpsertCrewJobSeat(ctx, seat)
}

func (s *Service) terminateJobSessions(ctx context.Context, job domain.CrewJob) {
	defer s.cleanupJobRuntimeState(job.ID)
	killer, ok := s.sessions.(sessionKiller)
	if !ok {
		return
	}
	for _, seat := range job.Seats {
		if seat.SessionID == "" {
			continue
		}
		_, _ = killer.Kill(ctx, seat.SessionID)
	}
}

func cleanStrings(in []string) []string {
	out := make([]string, 0, len(in))
	for _, item := range in {
		if trimmed := strings.TrimSpace(item); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
