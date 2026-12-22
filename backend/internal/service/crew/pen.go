// Fork addition (Crew). The Pen & handoffs: serializes non-split writers on a
// job's shared checkout so only one writer edits at a time while readers and
// split-worktree writers work concurrently without waiting.
package crew

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// HandoffInput passes the shared-checkout pen to another writer on the job.
type HandoffInput struct {
	ToMemberID    string
	TaskID        string
	Note          string
	CallerSession domain.SessionID
}

const penQueueSeparator = "\n\n---\n\n"

type penHandoff struct {
	job            domain.CrewJob
	target         domain.CrewMember
	targetSeat     domain.CrewJobSeat
	callerMemberID string
	queued         []string
	at             time.Time
}

func (s *Service) takePenForHandoff(ctx context.Context, projectID domain.ProjectID, jobID string, crew []domain.CrewMember, input HandoffInput) (penHandoff, error) {
	penLk := s.jobPenLock(jobID)
	penLk.Lock()
	defer penLk.Unlock()
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return penHandoff{}, err
	}
	if job.Phase != domain.CrewJobPhaseRunning {
		return penHandoff{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot hand off the pen while job is %s", job.Phase), nil)
	}
	if err := refuseWhilePaused(job); err != nil {
		return penHandoff{}, err
	}

	callerMemberID := ""
	if input.CallerSession != "" {
		callerMemberID, err = s.requireSeatOnJob(ctx, input.CallerSession, job.ID)
		if err != nil {
			return penHandoff{}, err
		}
		if callerMemberID != domain.CrewCaptainID && job.Pen != "" && job.Pen != callerMemberID {
			return penHandoff{}, apierr.Conflict("CREW_PEN_NOT_HELD", fmt.Sprintf("You do not hold the pen (currently held by %s)", job.Pen), nil)
		}
	}

	target, ok := domain.FindCrewMember(crew, input.ToMemberID)
	if !ok {
		return penHandoff{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", input.ToMemberID))
	}
	if target.Access != domain.CrewAccessWrites {
		return penHandoff{}, apierr.Invalid("CREW_PEN_TARGET_READONLY", fmt.Sprintf("%s is read-only and does not need the pen", target.Name), nil)
	}

	targetSeat, hasSeat := job.SeatFor(target.ID)
	if targetSeat.SplitBranch != "" {
		return penHandoff{}, apierr.Invalid("CREW_PEN_TARGET_SPLIT", fmt.Sprintf("%s works in a parallel split worktree (%s) and does not use the shared-checkout pen", target.Name, targetSeat.SplitBranch), nil)
	}
	if !hasSeat {
		targetSeat = domain.CrewJobSeat{
			JobID:     job.ID,
			MemberID:  target.ID,
			Position:  len(job.Seats),
			CreatedAt: s.now(),
		}
		if err := s.store.UpsertCrewJobSeat(ctx, targetSeat); err != nil {
			return penHandoff{}, err
		}
	} else if targetSeat.CompletedAt != nil {
		_ = s.store.ClearCrewJobSeatCompletedAt(ctx, job.ID, target.ID)
	}

	queued, remaining := takeQueued(job.PenQueue, target.ID)
	now := s.now()
	if err := s.store.UpdateCrewJobPen(ctx, job.ID, target.ID, remaining, now); err != nil {
		return penHandoff{}, err
	}
	return penHandoff{job: job, target: target, targetSeat: targetSeat, callerMemberID: callerMemberID, queued: queued, at: now}, nil
}

func takeQueued(queue []domain.CrewPenQueueItem, memberID string) (messages []string, remaining []domain.CrewPenQueueItem) {
	for _, item := range queue {
		if item.MemberID == memberID {
			messages = append(messages, item.Message)
		} else {
			remaining = append(remaining, item)
		}
	}
	return messages, remaining
}

// Handoff transfers the pen to ToMemberID, posts a handoff message in the room,
// spawns the target if on standby, and delivers any queued messages for it.
func (s *Service) Handoff(ctx context.Context, projectID domain.ProjectID, jobID string, input HandoffInput) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	handoff, err := s.takePenForHandoff(ctx, projectID, jobID, crew, input)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, target, targetSeat := handoff.job, handoff.target, handoff.targetSeat

	authorKind := domain.CrewAuthorUser
	senderName := "User"
	if input.CallerSession != "" {
		authorKind = domain.CrewAuthorMember
		senderName = crewMemberName(crew, handoff.callerMemberID)
	}
	note := strings.TrimSpace(input.Note)
	if note == "" {
		note = fmt.Sprintf("Handed the pen to @%s.", target.Name)
	}
	msg, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:            s.newID("msg"),
		JobID:         job.ID,
		AuthorKind:    authorKind,
		AuthorID:      handoff.callerMemberID,
		Kind:          domain.CrewMessageHandoff,
		Text:          note,
		Mentions:      []string{target.ID},
		HandoffToID:   target.ID,
		HandoffTaskID: strings.TrimSpace(input.TaskID),
		CreatedAt:     handoff.at,
	}, 0, 0)
	if err != nil {
		return domain.CrewJob{}, err
	}

	handoff.queued = append(handoff.queued, fmt.Sprintf("[Crew handoff · job %s · #%d · from %s]\nYou now hold the pen on branch %s.\n%s\n\nCommit your work on %s and pass the pen with `ao crew handoff <next>` when done.", job.ID, msg.Sequence, senderName, job.Branch, note, job.Branch))
	combined := strings.Join(handoff.queued, penQueueSeparator)

	if targetSeat.SessionID == "" {
		if spawnErr := s.spawnJobMember(ctx, projectID, job.ID, crew, target.ID, targetSeat.Position, combined); spawnErr != nil {
			penLk := s.jobPenLock(job.ID)
			penLk.Lock()
			if fresh, found, _ := s.store.GetCrewJob(ctx, job.ID); found && fresh.Pen == target.ID {
				_ = s.store.UpdateCrewJobPen(ctx, job.ID, job.Pen, job.PenQueue, s.now())
			}
			penLk.Unlock()
			return domain.CrewJob{}, spawnErr
		}
	} else if s.relay != nil {
		if _, relayErr := s.relay.RelaySessionChatTurn(ctx, targetSeat.SessionID, combined, msg.ID+":"+target.ID, ports.MessageDeliveryOptions{
			SenderSessionID: string(input.CallerSession),
			SenderName:      senderName,
			AuthoredByUser:  input.CallerSession == "",
		}); relayErr != nil {
			return domain.CrewJob{}, relayErr
		}
	}

	return s.GetJob(ctx, projectID, job.ID)
}

type penClaim struct {
	text    string
	queued  bool
	tookPen bool
	prevPen string
}

// claimPenOrQueue refreshes job and seat, then gives the seat the pen with its
// queued messages, or queues text behind a live holder.
func (s *Service) claimPenOrQueue(ctx context.Context, job *domain.CrewJob, seat *domain.CrewJobSeat, text string) (penClaim, error) {
	penLk := s.jobPenLock(job.ID)
	penLk.Lock()
	defer penLk.Unlock()
	fresh, found, err := s.store.GetCrewJob(ctx, job.ID)
	if err != nil {
		return penClaim{}, err
	}
	if found {
		*job = fresh
		if latestSeat, hasLatest := fresh.SeatFor(seat.MemberID); hasLatest {
			*seat = latestSeat
		}
	}
	holder := job.Pen
	if holder == seat.MemberID {
		return penClaim{text: text}, nil
	}
	if holder != "" && s.penHolderAlive(ctx, *job, holder) {
		job.PenQueue = append(job.PenQueue, domain.CrewPenQueueItem{
			MemberID: seat.MemberID,
			Message:  text,
		})
		return penClaim{queued: true}, s.store.UpdateCrewJobPen(ctx, job.ID, holder, job.PenQueue, s.now())
	}
	drained, remaining := takeQueued(job.PenQueue, seat.MemberID)
	job.Pen = seat.MemberID
	job.PenQueue = remaining
	if err := s.store.UpdateCrewJobPen(ctx, job.ID, seat.MemberID, remaining, s.now()); err != nil {
		return penClaim{}, err
	}
	return penClaim{text: strings.Join(append(drained, text), penQueueSeparator), tookPen: true, prevPen: holder}, nil
}

// deliverRoomTurnWithPen delivers a room turn immediately for readers, split
// writers, or the active pen holder; otherwise queues it until the pen passes.
func (s *Service) deliverRoomTurnWithPen(
	ctx context.Context,
	projectID domain.ProjectID,
	job *domain.CrewJob,
	crew []domain.CrewMember,
	seat domain.CrewJobSeat,
	deliveryText, dedupeKey string,
	msgSeq int64,
	opts ports.MessageDeliveryOptions,
) error {
	member, ok := domain.CrewMemberByID(crew, seat.MemberID)
	isSharedWriter := ok && member.Access == domain.CrewAccessWrites && seat.SplitBranch == ""

	claim := penClaim{text: deliveryText}
	if isSharedWriter && job.Phase == domain.CrewJobPhaseRunning {
		var err error
		claim, err = s.claimPenOrQueue(ctx, job, &seat, deliveryText)
		if err != nil {
			return err
		}
		if claim.queued {
			if job.PausedAt != nil && opts.AuthoredByUser {
				s.postSystemMessage(ctx, job.ID, fmt.Sprintf("@%s will answer once @%s hands over the pen, after the crew resumes.", crewMemberName(crew, seat.MemberID), crewMemberName(crew, job.Pen)), s.now())
			}
			return nil
		}
	}

	if seat.SessionID == "" {
		if job.Phase != domain.CrewJobPhaseRunning && seat.MemberID != domain.CrewCaptainID && seat.MemberID != domain.CrewPMID {
			return nil
		}
		prompt := claim.text
		if job.PausedAt != nil {
			if !opts.AuthoredByUser {
				return errJobPaused()
			}
			prompt = ""
		}
		if err := s.spawnJobMember(ctx, projectID, job.ID, crew, seat.MemberID, seat.Position, prompt); err != nil {
			if claim.tookPen {
				penLk := s.jobPenLock(job.ID)
				penLk.Lock()
				if fresh, found, _ := s.store.GetCrewJob(ctx, job.ID); found && fresh.Pen == seat.MemberID {
					_ = s.store.UpdateCrewJobPen(ctx, job.ID, claim.prevPen, fresh.PenQueue, s.now())
				}
				penLk.Unlock()
			}
			return err
		}
		if prompt != "" {
			return nil
		}
		fresh, found, err := s.store.GetCrewJob(ctx, job.ID)
		if err != nil || !found {
			return err
		}
		seat, _ = fresh.SeatFor(seat.MemberID)
	}
	if s.relay == nil {
		return nil
	}
	if handled, err := s.tryDeliverBusyRoomNotice(ctx, *job, seat, msgSeq, opts); err != nil || handled {
		return err
	}
	s.resumeIfExited(ctx, seat.SessionID)
	_, err := s.relay.RelaySessionChatTurn(ctx, seat.SessionID, claim.text, dedupeKey, opts)
	return err
}

// passPenToNext releases the pen held by memberID, giving it to the first
// eligible queued writer. ok is false when nobody took it over.
func (s *Service) passPenToNext(ctx context.Context, jobID string, crew []domain.CrewMember, memberID string) (next domain.CrewJobSeat, messages []string, ok bool) {
	penLk := s.jobPenLock(jobID)
	penLk.Lock()
	defer penLk.Unlock()
	job, found, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil || !found || job.Pen != memberID {
		return domain.CrewJobSeat{}, nil, false
	}
	index := slices.IndexFunc(job.PenQueue, func(item domain.CrewPenQueueItem) bool {
		if item.MemberID == memberID {
			return false
		}
		member, hasMember := domain.CrewMemberByID(crew, item.MemberID)
		seat, hasSeat := job.SeatFor(item.MemberID)
		return hasMember && member.Access == domain.CrewAccessWrites && hasSeat && seat.CompletedAt == nil && seat.SplitBranch == ""
	})
	if index < 0 {
		_ = s.store.UpdateCrewJobPen(ctx, job.ID, "", nil, s.now())
		return domain.CrewJobSeat{}, nil, false
	}
	next, _ = job.SeatFor(job.PenQueue[index].MemberID)
	messages, remaining := takeQueued(job.PenQueue[index:], next.MemberID)
	_ = s.store.UpdateCrewJobPen(ctx, job.ID, next.MemberID, remaining, s.now())
	return next, messages, true
}

// releasePenAndDrain releases the pen held by memberID and hands it to the
// first eligible queued writer, if any.
func (s *Service) releasePenAndDrain(ctx context.Context, projectID domain.ProjectID, job domain.CrewJob, crew []domain.CrewMember, memberID string) {
	for {
		next, messages, ok := s.passPenToNext(ctx, job.ID, crew, memberID)
		if !ok {
			return
		}
		combined := strings.Join(messages, penQueueSeparator)
		if next.SessionID == "" {
			if err := s.spawnJobMember(ctx, projectID, job.ID, crew, next.MemberID, next.Position, combined); err != nil {
				// Release pen from the failed candidate and advance to the next queued writer.
				memberID = next.MemberID
				continue
			}
			return
		}
		if s.relay != nil {
			_, _ = s.relay.RelaySessionChatTurn(ctx, next.SessionID, combined, fmt.Sprintf("pen-drain:%s:%d", next.MemberID, s.now().UnixNano()), ports.MessageDeliveryOptions{
				SenderName: "Crew",
			})
		}
		return
	}
}

func (s *Service) penHolderAlive(ctx context.Context, job domain.CrewJob, holderID string) bool {
	seat, ok := job.SeatFor(holderID)
	if !ok {
		return false
	}
	if seat.CompletedAt != nil || seat.SessionID == "" {
		return false
	}
	rec, found, err := s.store.GetSession(ctx, seat.SessionID)
	if err != nil || !found {
		return false
	}
	return !rec.IsTerminated && rec.ProvisionState != domain.SessionProvisionFailed && rec.Activity.State != domain.ActivityExited
}

// EnqueueDirectTurnForPen checks whether sessionID belongs to a shared-checkout
// writer on a running crew job while another live writer holds the pen. When
// true, text is appended to job.PenQueue so the writer never edits concurrently
// with the pen holder and receives text automatically when the pen passes.
func (s *Service) EnqueueDirectTurnForPen(ctx context.Context, sessionID domain.SessionID, text string) (queued bool, penHolder string, err error) {
	memberID, jobID, found, err := s.store.CrewSeatDetails(ctx, sessionID)
	if err != nil || !found || jobID == "" {
		return false, "", err
	}
	penLk := s.jobPenLock(jobID)
	penLk.Lock()
	defer penLk.Unlock()
	job, exists, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil || !exists || job.Phase != domain.CrewJobPhaseRunning {
		return false, "", err
	}
	crew, err := s.List(ctx, job.ProjectID)
	if err != nil {
		return false, "", err
	}
	member, ok := domain.CrewMemberByID(crew, memberID)
	if !ok || member.Access != domain.CrewAccessWrites {
		return false, "", nil
	}
	seat, hasSeat := job.SeatFor(memberID)
	if !hasSeat || seat.SplitBranch != "" || job.SplitBranchFor(memberID) != "" {
		return false, "", nil
	}
	holder := job.Pen
	if holder == "" || holder == memberID || !s.penHolderAlive(ctx, job, holder) {
		return false, "", nil
	}
	job.PenQueue = append(job.PenQueue, domain.CrewPenQueueItem{
		MemberID: memberID,
		Message:  strings.TrimSpace(text),
	})
	if err := s.store.UpdateCrewJobPen(ctx, job.ID, holder, job.PenQueue, s.now()); err != nil {
		return false, "", err
	}
	return true, crewMemberName(crew, holder), nil
}
