// Fork addition (Crew). Persistence for crew jobs, seats, room messages, and tasks.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

const crewTimeLayout = "2006-01-02T15:04:05.000000000Z"

func formatCrewTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(crewTimeLayout)
}

func parseCrewTime(raw string) time.Time {
	if raw == "" {
		return time.Time{}
	}
	if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
		return t.UTC()
	}
	return time.Time{}
}

// CreateCrewJob inserts a crew job along with its initial seats in one transaction.
func (s *Store) CreateCrewJob(ctx context.Context, job domain.CrewJob) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "create crew job "+job.ID, func(q *gen.Queries) error {
		linksJSON, _ := json.Marshal(nonNilLinks(job.InputLinks))
		planSummary, planSteps, pmBrief, approvedAt := marshalCrewPlan(job.Plan)
		budget := job.AgentMsgBudget
		if budget <= 0 {
			budget = 120
		}
		penQueueJSON, _ := json.Marshal(nonNilPenQueue(job.PenQueue))
		splitsJSON, _ := json.Marshal(nonNilPlanSplits(job.PlanSplits))
		var ownerID sql.NullString
		if job.OwnerSessionID != "" {
			ownerID = sql.NullString{String: string(job.OwnerSessionID), Valid: true}
		}
		titleSource := job.TitleSource
		if titleSource == "" {
			titleSource = domain.CrewJobTitleInput
		}
		if err := q.InsertCrewJob(ctx, gen.InsertCrewJobParams{
			ID:             job.ID,
			ProjectID:      string(job.ProjectID),
			Title:          job.Title,
			TitleSource:    string(titleSource),
			InputText:      job.InputText,
			InputLinksJson: string(linksJSON),
			Phase:          string(job.Phase),
			Branch:         job.Branch,
			PlanSummary:    planSummary,
			PlanStepsJson:  planSteps,
			PmBrief:        pmBrief,
			ApprovedAt:     approvedAt,
			AgentMsgCount:  int64(job.AgentMsgCount),
			AgentMsgBudget: int64(budget),
			LatestSequence: job.LatestSequence,
			OwnerSessionID: ownerID,
			PenMemberID:    job.Pen,
			PenQueueJson:   string(penQueueJSON),
			PRURL:          job.PRURL,
			PRNumber:       int64(job.PRNumber),
			PlanSplitsJson: string(splitsJSON),
			ArchivedAt:     nullableCrewTime(job.ArchivedAt),
			PausedAt:       nullableCrewTime(job.PausedAt),
			CreatedAt:      formatCrewTime(job.CreatedAt),
			UpdatedAt:      formatCrewTime(job.UpdatedAt),
		}); err != nil {
			return err
		}
		for i, seat := range job.Seats {
			pos := seat.Position
			if pos == 0 && i > 0 {
				pos = i
			}
			if err := q.UpsertCrewJobSeat(ctx, toUpsertCrewJobSeatParams(job.ID, seat, pos)); err != nil {
				return errors.Errorf("seat %s: %w", seat.MemberID, err)
			}
		}
		return nil
	})
}

// GetCrewJob reads one crew job together with its seats and tasks.
func (s *Store) GetCrewJob(ctx context.Context, jobID string) (domain.CrewJob, bool, error) {
	row, err := s.qr.GetCrewJob(ctx, jobID)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.CrewJob{}, false, nil
	}
	if err != nil {
		return domain.CrewJob{}, false, errors.Errorf("get crew job %s: %w", jobID, err)
	}
	job, err := s.hydrateCrewJob(ctx, row)
	if err != nil {
		return domain.CrewJob{}, false, err
	}
	return job, true, nil
}

// ListRunningCrewJobIDs lists every project's approved jobs that are neither paused nor closed.
func (s *Store) ListRunningCrewJobIDs(ctx context.Context) ([]string, error) {
	return s.qr.ListRunningCrewJobIDs(ctx)
}

// ListCrewJobs returns a project's crew jobs newest first, hydrated with seats and tasks.
func (s *Store) ListCrewJobs(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewJob, error) {
	pid := string(projectID)
	rows, err := s.qr.ListCrewJobsByProject(ctx, pid)
	if err != nil {
		return nil, errors.Errorf("list crew jobs for %s: %w", projectID, err)
	}
	if len(rows) == 0 {
		return []domain.CrewJob{}, nil
	}
	allSeats, err := s.qr.ListCrewJobSeatsByProject(ctx, pid)
	if err != nil {
		return nil, errors.Errorf("list seats for project %s: %w", projectID, err)
	}
	allTasks, err := s.qr.ListCrewTasksByProject(ctx, pid)
	if err != nil {
		return nil, errors.Errorf("list tasks for project %s: %w", projectID, err)
	}
	seatsByJob := make(map[string][]gen.CrewJobSeat, len(rows))
	for _, seat := range allSeats {
		seatsByJob[seat.JobID] = append(seatsByJob[seat.JobID], seat)
	}
	tasksByJob := make(map[string][]gen.CrewTask, len(rows))
	for _, task := range allTasks {
		tasksByJob[task.JobID] = append(tasksByJob[task.JobID], task)
	}
	out := make([]domain.CrewJob, 0, len(rows))
	for _, row := range rows {
		out = append(out, assembleCrewJob(row, seatsByJob[row.ID], tasksByJob[row.ID]))
	}
	return out, nil
}

func (s *Store) hydrateCrewJob(ctx context.Context, row gen.CrewJob) (domain.CrewJob, error) {
	seats, err := s.qr.ListCrewJobSeats(ctx, row.ID)
	if err != nil {
		return domain.CrewJob{}, errors.Errorf("list seats for job %s: %w", row.ID, err)
	}
	tasks, err := s.qr.ListCrewTasks(ctx, row.ID)
	if err != nil {
		return domain.CrewJob{}, errors.Errorf("list tasks for job %s: %w", row.ID, err)
	}
	return assembleCrewJob(row, seats, tasks), nil
}

func assembleCrewJob(row gen.CrewJob, seats []gen.CrewJobSeat, tasks []gen.CrewTask) domain.CrewJob {
	var links []domain.CrewLink
	if json.Unmarshal([]byte(row.InputLinksJson), &links) != nil {
		links = nil
	}
	var steps []string
	if json.Unmarshal([]byte(row.PlanStepsJson), &steps) != nil {
		steps = nil
	}
	var plan *domain.CrewPlan
	if row.PlanSummary != "" || len(steps) > 0 || row.PmBrief != "" || row.ApprovedAt != "" {
		p := &domain.CrewPlan{
			Summary: row.PlanSummary,
			Steps:   nonNilSlice(steps),
			PMBrief: row.PmBrief,
		}
		if t := parseCrewTime(row.ApprovedAt); !t.IsZero() {
			p.ApprovedAt = &t
		}
		plan = p
	}
	jobSeats := make([]domain.CrewJobSeat, 0, len(seats))
	for _, seat := range seats {
		jobSeats = append(jobSeats, crewJobSeatFromGen(seat))
	}
	jobTasks := make([]domain.CrewTask, 0, len(tasks))
	for _, task := range tasks {
		jobTasks = append(jobTasks, crewTaskFromGen(task))
	}
	var penQueue []domain.CrewPenQueueItem
	if json.Unmarshal([]byte(row.PenQueueJson), &penQueue) != nil {
		penQueue = nil
	}
	var planSplits []domain.CrewPlanSplit
	if json.Unmarshal([]byte(row.PlanSplitsJson), &planSplits) != nil {
		planSplits = nil
	}
	titleSource := domain.CrewJobTitleSource(row.TitleSource)
	if titleSource == "" {
		titleSource = domain.CrewJobTitleInput
	}
	return domain.CrewJob{
		ID:             row.ID,
		ProjectID:      domain.ProjectID(row.ProjectID),
		Title:          row.Title,
		TitleSource:    titleSource,
		InputText:      row.InputText,
		InputLinks:     nonNilLinks(links),
		Phase:          domain.CrewJobPhase(row.Phase),
		Branch:         row.Branch,
		OwnerSessionID: domain.SessionID(row.OwnerSessionID.String),
		Plan:           plan,
		PlanSplits:     nonNilPlanSplits(planSplits),
		Seats:          jobSeats,
		Tasks:          jobTasks,
		Pen:            row.PenMemberID,
		PenQueue:       nonNilPenQueue(penQueue),
		PRURL:          row.PRURL,
		PRNumber:       int(row.PRNumber),
		AgentMsgCount:  int(row.AgentMsgCount),
		AgentMsgBudget: int(row.AgentMsgBudget),
		LatestSequence: row.LatestSequence,
		ArchivedAt:     parseOptionalCrewTime(row.ArchivedAt.String),
		PausedAt:       parseOptionalCrewTime(row.PausedAt.String),
		CreatedAt:      parseCrewTime(row.CreatedAt),
		UpdatedAt:      parseCrewTime(row.UpdatedAt),
	}
}

// UpdateCrewJobPlan stores a submitted plan, sets phase to awaiting_approval,
// and upserts any plan seats and tasks atomically.
func (s *Store) UpdateCrewJobPlan(ctx context.Context, jobID string, phase domain.CrewJobPhase, plan domain.CrewPlan, splits []domain.CrewPlanSplit, seats []domain.CrewJobSeat, tasks []domain.CrewTask, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.inTx(ctx, "update crew job plan "+jobID, func(q *gen.Queries) error {
		stepsJSON, _ := json.Marshal(nonNilSlice(plan.Steps))
		splitsJSON, _ := json.Marshal(nonNilPlanSplits(splits))
		stamp := formatCrewTime(now)
		rows, err := q.UpdateCrewJobPlan(ctx, gen.UpdateCrewJobPlanParams{
			Phase:          string(phase),
			PlanSummary:    plan.Summary,
			PlanStepsJson:  string(stepsJSON),
			PmBrief:        plan.PMBrief,
			PlanSplitsJson: string(splitsJSON),
			UpdatedAt:      stamp,
			ID:             jobID,
		})
		if err != nil {
			return err
		}
		if rows == 0 {
			return domain.ErrCrewJobPlanSettled
		}
		if err := q.DeleteUnspawnedNonCoreSeatsByJob(ctx, gen.DeleteUnspawnedNonCoreSeatsByJobParams{
			JobID:     jobID,
			CaptainID: domain.CrewCaptainID,
			PmID:      domain.CrewPMID,
		}); err != nil {
			return errors.Errorf("clear stale preselected seats: %w", err)
		}
		for i, seat := range seats {
			pos := seat.Position
			if pos == 0 && i > 0 {
				pos = i
			}
			if err := q.UpsertCrewJobSeat(ctx, toUpsertCrewJobSeatParams(jobID, seat, pos)); err != nil {
				return errors.Errorf("seat %s: %w", seat.MemberID, err)
			}
		}
		if err := q.DeleteCrewTasksByJob(ctx, jobID); err != nil {
			return errors.Errorf("clear prior plan tasks: %w", err)
		}
		for i, task := range tasks {
			pos := task.Position
			if pos == 0 && i > 0 {
				pos = i
			}
			if err := q.UpsertCrewTask(ctx, gen.UpsertCrewTaskParams{
				ID:         task.ID,
				JobID:      jobID,
				Position:   int64(pos),
				Title:      task.Title,
				AssigneeID: task.AssigneeID,
				State:      string(task.State),
				UpdatedAt:  stamp,
			}); err != nil {
				return errors.Errorf("task %s: %w", task.ID, err)
			}
		}
		return nil
	})
}

// ApproveCrewJob transitions a job from awaiting_approval to running and records its approval timestamp.
func (s *Store) ApproveCrewJob(ctx context.Context, jobID string, approvedAt time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	stamp := formatCrewTime(approvedAt)
	rows, err := s.qw.UpdateCrewJobApproval(ctx, gen.UpdateCrewJobApprovalParams{
		Phase:      string(domain.CrewJobPhaseRunning),
		ApprovedAt: stamp,
		UpdatedAt:  stamp,
		ID:         jobID,
	})
	if err != nil {
		return err
	}
	if rows == 0 {
		return domain.ErrCrewJobNotAwaitingApproval
	}
	return nil
}

// UpdateCrewJobBranch atomically updates a job's branch when it still holds oldBranch and has no PR.
func (s *Store) UpdateCrewJobBranch(ctx context.Context, jobID, oldBranch, newBranch string, now time.Time) (bool, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	rows, err := s.qw.UpdateCrewJobBranch(ctx, gen.UpdateCrewJobBranchParams{
		Branch:    newBranch,
		UpdatedAt: formatCrewTime(now),
		ID:        jobID,
		Branch_2:  oldBranch,
	})
	return rows > 0, err
}

// ClearCrewJobSeatCompletedAt clears completed_at so a reactivated seat can hold the pen again.
func (s *Store) ClearCrewJobSeatCompletedAt(ctx context.Context, jobID, memberID string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.ClearCrewJobSeatCompletedAt(ctx, gen.ClearCrewJobSeatCompletedAtParams{
		JobID:    jobID,
		MemberID: memberID,
	})
}

// UpdateCrewJobPausedAt sets or clears a job's paused_at timestamp.
func (s *Store) UpdateCrewJobPausedAt(ctx context.Context, jobID string, pausedAt *time.Time, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.UpdateCrewJobPausedAt(ctx, gen.UpdateCrewJobPausedAtParams{
		PausedAt:  nullableCrewTime(pausedAt),
		UpdatedAt: formatCrewTime(now),
		ID:        jobID,
	})
}

// UpdateCrewJobPhase updates a job's phase and updated_at timestamp.
func (s *Store) UpdateCrewJobPhase(ctx context.Context, jobID string, phase domain.CrewJobPhase, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.UpdateCrewJobPhase(ctx, gen.UpdateCrewJobPhaseParams{
		Phase:     string(phase),
		UpdatedAt: formatCrewTime(now),
		ID:        jobID,
	})
}

// ApplyCrewJobGeneratedTitle stores a generated or fallback title unless the
// user has already renamed the job. Reports whether the row was updated.
func (s *Store) ApplyCrewJobGeneratedTitle(ctx context.Context, jobID, title string, source domain.CrewJobTitleSource, now time.Time) (bool, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	rows, err := s.qw.ApplyCrewJobGeneratedTitle(ctx, gen.ApplyCrewJobGeneratedTitleParams{
		Title:       title,
		TitleSource: string(source),
		UpdatedAt:   formatCrewTime(now),
		ID:          jobID,
	})
	return rows > 0, err
}

// UpdateCrewJob atomically applies optional title and archive changes to a crew job in one transaction.
func (s *Store) UpdateCrewJob(ctx context.Context, jobID string, title *string, source domain.CrewJobTitleSource, updateArchived bool, archivedAt *time.Time, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	stamp := formatCrewTime(now)
	return s.inTx(ctx, "update crew job "+jobID, func(q *gen.Queries) error {
		if title != nil {
			if err := q.UpdateCrewJobTitle(ctx, gen.UpdateCrewJobTitleParams{
				Title:       *title,
				TitleSource: string(source),
				UpdatedAt:   stamp,
				ID:          jobID,
			}); err != nil {
				return err
			}
		}
		if updateArchived {
			if err := q.UpdateCrewJobArchivedAt(ctx, gen.UpdateCrewJobArchivedAtParams{
				ArchivedAt: nullableCrewTime(archivedAt),
				UpdatedAt:  stamp,
				ID:         jobID,
			}); err != nil {
				return err
			}
		}
		return nil
	})
}

// UpdateCrewJobOwner persists the shared-checkout owner session for a crew job.
func (s *Store) UpdateCrewJobOwner(ctx context.Context, jobID string, owner domain.SessionID, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var ownerID sql.NullString
	if owner != "" {
		ownerID = sql.NullString{String: string(owner), Valid: true}
	}
	return s.qw.UpdateCrewJobOwner(ctx, gen.UpdateCrewJobOwnerParams{
		OwnerSessionID: ownerID,
		UpdatedAt:      formatCrewTime(now),
		ID:             jobID,
	})
}

// UpdateCrewJobPen persists the current pen holder and queued writer deliveries.
func (s *Store) UpdateCrewJobPen(ctx context.Context, jobID, penMemberID string, queue []domain.CrewPenQueueItem, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	queueJSON, _ := json.Marshal(nonNilPenQueue(queue))
	return s.qw.UpdateCrewJobPen(ctx, gen.UpdateCrewJobPenParams{
		PenMemberID:  penMemberID,
		PenQueueJson: string(queueJSON),
		UpdatedAt:    formatCrewTime(now),
		ID:           jobID,
	})
}

// UpdateCrewJobPR persists the job's single pull request URL and number.
func (s *Store) UpdateCrewJobPR(ctx context.Context, jobID, prURL string, prNumber int, now time.Time) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.UpdateCrewJobPR(ctx, gen.UpdateCrewJobPRParams{
		PRURL:     prURL,
		PRNumber:  int64(prNumber),
		UpdatedAt: formatCrewTime(now),
		ID:        jobID,
	})
}

// UpsertCrewJobSeat inserts or updates one member seat on a job.
func (s *Store) UpsertCrewJobSeat(ctx context.Context, seat domain.CrewJobSeat) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	return s.qw.UpsertCrewJobSeat(ctx, toUpsertCrewJobSeatParams(seat.JobID, seat, seat.Position))
}

// CrewJobSeatBySession looks up the job seat bound to a session.
func (s *Store) CrewJobSeatBySession(ctx context.Context, sessionID domain.SessionID) (domain.CrewJobSeat, bool, error) {
	row, err := s.qr.GetCrewJobSeatBySession(ctx, sql.NullString{String: string(sessionID), Valid: sessionID != ""})
	if errors.Is(err, sql.ErrNoRows) {
		return domain.CrewJobSeat{}, false, nil
	}
	if err != nil {
		return domain.CrewJobSeat{}, false, errors.Errorf("get crew job seat by session %s: %w", sessionID, err)
	}
	return crewJobSeatFromGen(row), true, nil
}

// AppendCrewMessage assigns the next monotonic sequence for jobID under writeMu,
// inserts the message, and updates the job's sequence and agent-budget counters.
func (s *Store) AppendCrewMessage(ctx context.Context, msg domain.CrewRoomMessage, agentMsgDelta, budgetDelta int) (domain.CrewRoomMessage, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var saved domain.CrewRoomMessage
	err := s.inTx(ctx, "append crew message "+msg.JobID, func(q *gen.Queries) error {
		job, err := q.GetCrewJob(ctx, msg.JobID)
		if err != nil {
			return err
		}
		seq, err := q.NextCrewMessageSequence(ctx, msg.JobID)
		if err != nil {
			return err
		}
		mentionsJSON, _ := json.Marshal(nonNilSlice(msg.Mentions))
		createdAt := msg.CreatedAt.UTC()
		stamp := formatCrewTime(createdAt)
		if err := q.InsertCrewMessage(ctx, gen.InsertCrewMessageParams{
			ID:            msg.ID,
			JobID:         msg.JobID,
			Sequence:      seq,
			AuthorKind:    string(msg.AuthorKind),
			AuthorID:      msg.AuthorID,
			Kind:          string(msg.Kind),
			Text:          msg.Text,
			MentionsJson:  string(mentionsJSON),
			HandoffToID:   msg.HandoffToID,
			HandoffTaskID: msg.HandoffTaskID,
			CreatedAt:     stamp,
		}); err != nil {
			return err
		}
		nextCount := job.AgentMsgCount + int64(agentMsgDelta)
		nextBudget := job.AgentMsgBudget + int64(budgetDelta)
		if err := q.UpdateCrewJobMessageCounters(ctx, gen.UpdateCrewJobMessageCountersParams{
			LatestSequence: seq,
			AgentMsgCount:  nextCount,
			AgentMsgBudget: nextBudget,
			UpdatedAt:      stamp,
			ID:             msg.JobID,
		}); err != nil {
			return err
		}
		saved = msg
		saved.Sequence = seq
		saved.Mentions = nonNilSlice(msg.Mentions)
		saved.CreatedAt = createdAt
		return nil
	})
	return saved, err
}

// GetCrewMessage reads one room message by ID.
func (s *Store) GetCrewMessage(ctx context.Context, id string) (domain.CrewRoomMessage, bool, error) {
	row, err := s.qr.GetCrewMessage(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.CrewRoomMessage{}, false, nil
	}
	if err != nil {
		return domain.CrewRoomMessage{}, false, errors.Errorf("get crew message %s: %w", id, err)
	}
	return crewMessageFromGen(row), true, nil
}

// ListCrewMessagesAfter returns a job's room messages strictly after sequence, oldest first.
func (s *Store) ListCrewMessagesAfter(ctx context.Context, jobID string, afterSequence int64) ([]domain.CrewRoomMessage, error) {
	rows, err := s.qr.ListCrewMessagesAfter(ctx, gen.ListCrewMessagesAfterParams{
		JobID:    jobID,
		Sequence: afterSequence,
	})
	if err != nil {
		return nil, errors.Errorf("list crew messages for %s: %w", jobID, err)
	}
	out := make([]domain.CrewRoomMessage, 0, len(rows))
	for _, row := range rows {
		out = append(out, crewMessageFromGen(row))
	}
	return out, nil
}

// ListRecentCrewMessagesByAuthor returns recent messages from one author in a job, newest first.
func (s *Store) ListRecentCrewMessagesByAuthor(ctx context.Context, jobID string, authorKind domain.CrewAuthorKind, authorID string, since time.Time) ([]domain.CrewRoomMessage, error) {
	rows, err := s.qr.ListRecentCrewMessagesByAuthor(ctx, gen.ListRecentCrewMessagesByAuthorParams{
		JobID:      jobID,
		AuthorKind: string(authorKind),
		AuthorID:   authorID,
		CreatedAt:  formatCrewTime(since),
	})
	if err != nil {
		return nil, errors.Errorf("list recent crew messages for %s: %w", jobID, err)
	}
	out := make([]domain.CrewRoomMessage, 0, len(rows))
	for _, row := range rows {
		out = append(out, crewMessageFromGen(row))
	}
	return out, nil
}

// UpsertCrewTask saves what build makes of the task's current row, which is nil for a new task.
func (s *Store) UpsertCrewTask(ctx context.Context, jobID, taskID string, build func(existing *domain.CrewTask) (domain.CrewTask, error)) (domain.CrewTask, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var saved domain.CrewTask
	err := s.inTx(ctx, "upsert crew task "+taskID, func(q *gen.Queries) error {
		var existing *domain.CrewTask
		row, err := q.GetCrewTask(ctx, gen.GetCrewTaskParams{JobID: jobID, ID: taskID})
		if err == nil {
			task := crewTaskFromGen(row)
			existing = &task
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if saved, err = build(existing); err != nil {
			return err
		}
		position := int64(saved.Position)
		if existing != nil {
			position = int64(existing.Position)
		} else if position == 0 {
			if position, err = q.NextCrewTaskPosition(ctx, jobID); err != nil {
				return err
			}
		}
		saved.ID, saved.JobID = taskID, jobID
		saved.Position, saved.UpdatedAt = int(position), saved.UpdatedAt.UTC()
		return q.UpsertCrewTask(ctx, gen.UpsertCrewTaskParams{
			ID:         saved.ID,
			JobID:      saved.JobID,
			Position:   position,
			Title:      saved.Title,
			AssigneeID: saved.AssigneeID,
			State:      string(saved.State),
			UpdatedAt:  formatCrewTime(saved.UpdatedAt),
		})
	})
	return saved, err
}

// UpdateQueuedCrewNotice rewrites a still-queued room notice, so repeated posts stay one turn.
func (s *Store) UpdateQueuedCrewNotice(ctx context.Context, conversationID, turnID, text string, now time.Time) (bool, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	rows, err := s.qw.UpdateQueuedCrewNoticeMessage(ctx, gen.UpdateQueuedCrewNoticeMessageParams{
		Text:           text,
		UpdatedAt:      now,
		ConversationID: conversationID,
		TurnID:         sql.NullString{String: turnID, Valid: turnID != ""},
	})
	if err != nil {
		return false, errors.Errorf("update queued crew notice %s: %w", turnID, err)
	}
	return rows > 0, nil
}

func toUpsertCrewJobSeatParams(jobID string, seat domain.CrewJobSeat, position int) gen.UpsertCrewJobSeatParams {
	var sessionID sql.NullString
	if seat.SessionID != "" {
		sessionID = sql.NullString{String: string(seat.SessionID), Valid: true}
	}
	var completedAt string
	if seat.CompletedAt != nil {
		completedAt = formatCrewTime(*seat.CompletedAt)
	}
	var standby int64
	if seat.Standby {
		standby = 1
	}
	createdAt := seat.CreatedAt.UTC()
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	}
	var splitMerged int64
	if seat.SplitMerged {
		splitMerged = 1
	}
	return gen.UpsertCrewJobSeatParams{
		JobID:             jobID,
		MemberID:          seat.MemberID,
		Position:          int64(position),
		SessionID:         sessionID,
		Standby:           standby,
		CalledReason:      seat.CalledReason,
		DoneNote:          seat.DoneNote,
		CompletedAt:       completedAt,
		SplitBranch:       seat.SplitBranch,
		SplitWorktreePath: seat.SplitWorktreePath,
		SplitMerged:       splitMerged,
		CreatedAt:         formatCrewTime(createdAt),
	}
}

func crewJobSeatFromGen(row gen.CrewJobSeat) domain.CrewJobSeat {
	seat := domain.CrewJobSeat{
		JobID:             row.JobID,
		MemberID:          row.MemberID,
		Position:          int(row.Position),
		SessionID:         domain.SessionID(row.SessionID.String),
		Standby:           row.Standby != 0,
		CalledReason:      row.CalledReason,
		DoneNote:          row.DoneNote,
		SplitBranch:       row.SplitBranch,
		SplitWorktreePath: row.SplitWorktreePath,
		SplitMerged:       row.SplitMerged != 0,
		StoppedByPause:    row.StoppedByPause != 0,
		CreatedAt:         parseCrewTime(row.CreatedAt),
	}
	if t := parseCrewTime(row.CompletedAt); !t.IsZero() {
		seat.CompletedAt = &t
	}
	return seat
}

func crewTaskFromGen(row gen.CrewTask) domain.CrewTask {
	return domain.CrewTask{
		ID:         row.ID,
		JobID:      row.JobID,
		Position:   int(row.Position),
		Title:      row.Title,
		AssigneeID: row.AssigneeID,
		State:      domain.CrewTaskState(row.State),
		UpdatedAt:  parseCrewTime(row.UpdatedAt),
	}
}

func crewMessageFromGen(row gen.CrewMessage) domain.CrewRoomMessage {
	var mentions []string
	if json.Unmarshal([]byte(row.MentionsJson), &mentions) != nil {
		mentions = nil
	}
	return domain.CrewRoomMessage{
		ID:            row.ID,
		JobID:         row.JobID,
		Sequence:      row.Sequence,
		AuthorKind:    domain.CrewAuthorKind(row.AuthorKind),
		AuthorID:      row.AuthorID,
		Kind:          domain.CrewMessageKind(row.Kind),
		Text:          row.Text,
		Mentions:      nonNilSlice(mentions),
		HandoffToID:   row.HandoffToID,
		HandoffTaskID: row.HandoffTaskID,
		CreatedAt:     parseCrewTime(row.CreatedAt),
	}
}

func marshalCrewPlan(plan *domain.CrewPlan) (summary, stepsJSON, pmBrief, approvedAt string) {
	if plan == nil {
		return "", "[]", "", ""
	}
	raw, _ := json.Marshal(nonNilSlice(plan.Steps))
	if plan.ApprovedAt != nil {
		approvedAt = formatCrewTime(*plan.ApprovedAt)
	}
	return plan.Summary, string(raw), plan.PMBrief, approvedAt
}

func nonNilPenQueue(items []domain.CrewPenQueueItem) []domain.CrewPenQueueItem {
	if items == nil {
		return []domain.CrewPenQueueItem{}
	}
	return items
}

func nonNilPlanSplits(items []domain.CrewPlanSplit) []domain.CrewPlanSplit {
	if items == nil {
		return []domain.CrewPlanSplit{}
	}
	return items
}

func nonNilLinks(in []domain.CrewLink) []domain.CrewLink {
	if in == nil {
		return []domain.CrewLink{}
	}
	return in
}
