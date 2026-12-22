// Fork addition (Crew). The Pen & handoffs: serializes non-split writers on a
// job's shared checkout so only one writer edits at a time while readers and
// split-worktree writers work concurrently without waiting.
package crew

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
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

var (
	errTurnRecorded = errors.New("the message reached the member's chat but its agent may not have started")
	errJobMissing   = apierr.NotFound("CREW_JOB_NOT_FOUND", "Unknown crew job")
	errPenChanging  = apierr.Conflict("CREW_PEN_ACTIVE", "The pen is being moved, or split branches are being merged. Try again in a moment", nil)
)

// needsPen reports a member who edits the job's shared checkout.
func needsPen(job domain.CrewJob, crew []domain.CrewMember, memberID string) bool {
	member, ok := domain.CrewMemberByID(crew, memberID)
	seat, _ := job.SeatFor(memberID)
	return ok && member.Access == domain.CrewAccessWrites && seat.SplitBranch == "" && job.SplitBranchFor(memberID) == ""
}

// editPen changes a job's pen and queue in one step. edit must not deliver, spawn or call a chat: a chat asks for the pen under its own lock.
func (s *Service) editPen(ctx context.Context, jobID string, edit func(job *domain.CrewJob) error) (domain.CrewJob, error) {
	penLk := s.jobPenLock(jobID)
	penLk.Lock()
	defer penLk.Unlock()
	job, found, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !found {
		return domain.CrewJob{}, errJobMissing
	}
	pen, queue := job.Pen, slices.Clone(job.PenQueue)
	if err := edit(&job); err != nil {
		return job, err
	}
	if job.Pen == pen && slices.Equal(job.PenQueue, queue) {
		return job, nil
	}
	return job, s.store.UpdateCrewJobPen(ctx, job.ID, job.Pen, job.PenQueue, s.now())
}

// penClaim is what a delivery changed before it was sent, so that finishClaim can keep it or take it back.
type penClaim struct {
	seat    domain.CrewJobSeat
	items   []domain.CrewPenQueueItem
	took    bool
	prevPen string
	release func()
}

func (c penClaim) drop() {
	if c.release != nil {
		c.release()
	}
}

// claimPen gives seat the pen with the messages waiting for it, which stay queued until finishClaim. Call it inside editPen.
func (s *Service) claimPen(ctx context.Context, job *domain.CrewJob, seat domain.CrewJobSeat) (penClaim, error) {
	if err := s.reopenSeat(ctx, seat); err != nil {
		return penClaim{}, err
	}
	claim := penClaim{seat: seat, took: job.Pen != seat.MemberID, prevPen: job.Pen}
	job.Pen = seat.MemberID
	s.forgetPenWait(job.ID, seat.MemberID)
	releases := []func(){s.markBusy(job.ID, seat.MemberID)}
	for i := range job.PenQueue {
		item := &job.PenQueue[i]
		if item.MemberID != seat.MemberID || (item.ID != "" && s.isBusy(job.ID, item.ID)) {
			continue
		}
		item.ID = cmp.Or(item.ID, s.newID("pen"))
		claim.items = append(claim.items, *item)
		releases = append(releases, s.markBusy(job.ID, item.ID))
	}
	claim.release = func() {
		for _, release := range releases {
			release()
		}
	}
	return claim, nil
}

// finishClaim removes the messages a claim delivered, or gives back the pen and the finished seat when cause says nothing arrived.
func (s *Service) finishClaim(ctx context.Context, claim penClaim, cause error) {
	defer claim.drop()
	jobID, memberID := claim.seat.JobID, claim.seat.MemberID
	undo := cause != nil && !errors.Is(cause, errTurnRecorded)
	reclose := undo && claim.seat.CompletedAt != nil
	if len(claim.items) == 0 && !reclose && (!undo || !claim.took) {
		return
	}
	ctx = context.WithoutCancel(ctx)
	_, err := s.editPen(ctx, jobID, func(job *domain.CrewJob) error {
		if !undo {
			job.PenQueue = slices.DeleteFunc(job.PenQueue, func(item domain.CrewPenQueueItem) bool { return slices.Contains(claim.items, item) })
			return nil
		}
		if claim.took && job.Pen == memberID {
			job.Pen = claim.prevPen
		}
		if seat, seated := job.SeatFor(memberID); seated && reclose {
			seat.CompletedAt, seat.DoneNote = claim.seat.CompletedAt, claim.seat.DoneNote
			s.logFailure("finish seat again", jobID, s.store.UpsertCrewJobSeat(ctx, seat))
		}
		return nil
	})
	s.logFailure("finish pen claim", jobID, err)
	if undo || err != nil {
		s.setStalled(jobID, memberID)
	}
}

// reopenSeat puts a member who had finished back to work, so the pen counts it as live.
func (s *Service) reopenSeat(ctx context.Context, seat domain.CrewJobSeat) error {
	if seat.CompletedAt == nil {
		return nil
	}
	return s.store.ClearCrewJobSeatCompletedAt(ctx, seat.JobID, seat.MemberID)
}

func joinQueued(items []domain.CrewPenQueueItem, last ...string) string {
	texts := make([]string, 0, len(items)+len(last))
	for _, item := range items {
		texts = append(texts, item.Message)
	}
	return strings.Join(append(texts, last...), penQueueSeparator)
}

// penQueueKey is the same for the same messages, so the chat drops a second delivery after a crash.
func penQueueKey(items []domain.CrewPenQueueItem) string {
	hash := sha256.New()
	for _, item := range items {
		hash.Write([]byte(item.ID + "\x00"))
	}
	return "pen-drain-" + hex.EncodeToString(hash.Sum(nil)[:16])
}

// checkHandoff returns the member to get the pen and the calling member's ID, which is empty for the user.
func (s *Service) checkHandoff(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember, input HandoffInput) (target domain.CrewMember, callerID string, err error) {
	if job.Phase != domain.CrewJobPhaseRunning {
		return target, "", apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot hand off the pen while job is %s", job.Phase), nil)
	}
	if err := refuseWhilePaused(job, input.CallerSession); err != nil {
		return target, "", err
	}
	if input.CallerSession != "" {
		if callerID, err = s.requireSeatOnJob(ctx, input.CallerSession, job); err != nil {
			return target, "", err
		}
	}
	target, ok := domain.FindCrewMember(crew, input.ToMemberID)
	if callerID != "" && callerID != domain.CrewCaptainID && callerID != job.Pen {
		if job.Pen != "" {
			return target, "", apierr.Conflict("CREW_PEN_NOT_HELD", fmt.Sprintf("You do not hold the pen (currently held by %s)", job.Pen), nil)
		}
		if target.ID != callerID {
			return target, "", apierr.Conflict("CREW_PEN_NOT_HELD", "You do not hold the pen. Ask the Captain to hand it over", nil)
		}
	}
	if !ok {
		return target, "", apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", input.ToMemberID))
	}
	if target.Access != domain.CrewAccessWrites {
		return target, "", apierr.Invalid("CREW_PEN_TARGET_READONLY", fmt.Sprintf("%s is read-only and does not need the pen", target.Name), nil)
	}
	if !needsPen(job, crew, target.ID) {
		seat, _ := job.SeatFor(target.ID)
		return target, "", apierr.Invalid("CREW_PEN_TARGET_SPLIT", fmt.Sprintf("%s works in a parallel split worktree (%s) and does not use the shared-checkout pen", target.Name, cmp.Or(seat.SplitBranch, job.SplitBranchFor(target.ID))), nil)
	}
	return target, callerID, nil
}

// Handoff transfers the pen to ToMemberID, posts a handoff message in the room,
// spawns the target if on standby, and delivers any queued messages for it.
func (s *Service) Handoff(ctx context.Context, projectID domain.ProjectID, jobID string, input HandoffInput) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	target, callerID, err := s.checkHandoff(ctx, job, crew, input)
	if err != nil {
		return domain.CrewJob{}, err
	}
	ctx = context.WithoutCancel(ctx)
	s.clearStalled(job.ID)
	err = s.movePen(ctx, job, crew, target, callerID, input)
	s.settlePen(ctx, jobID, crew)
	if err != nil {
		return domain.CrewJob{}, err
	}
	return s.GetJob(ctx, projectID, job.ID)
}

// movePen gives target the pen job shows, after stopping a holder that did not ask for it, or leaves everything as it was.
func (s *Service) movePen(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember, target domain.CrewMember, callerID string, input HandoffInput) (err error) {
	stopHolder := job.Pen != "" && job.Pen != target.ID && job.Pen != callerID
	if stopHolder {
		unblock, free := s.claimBusy(job.ID, "")
		if !free {
			return errPenChanging
		}
		defer func() {
			unblock()
			// The chat of whoever has the pen now held its messages meanwhile, the handoff among them.
			if fresh, found, readErr := s.store.GetCrewJob(ctx, job.ID); readErr == nil && found && fresh.Pen != "" {
				s.sendHeldTurns(ctx, fresh, crew, fresh.Pen)
			}
		}()
		if err := s.stopPenHolder(ctx, job, crew); err != nil {
			return err
		}
	}
	var claim penClaim
	seated := true
	_, err = s.editPen(ctx, job.ID, func(fresh *domain.CrewJob) (err error) {
		if _, _, err := s.checkHandoff(ctx, *fresh, crew, input); err != nil {
			return err
		}
		if !stopHolder && s.isBusy(job.ID, "") {
			return errPenChanging
		}
		if fresh.Pen != job.Pen {
			return apierr.Conflict("CREW_PEN_ACTIVE", "The pen moved meanwhile. Check who has it and try again", nil)
		}
		var seat domain.CrewJobSeat
		if seat, seated = fresh.SeatFor(target.ID); !seated {
			seat = domain.CrewJobSeat{JobID: job.ID, MemberID: target.ID, Position: len(fresh.Seats), CreatedAt: s.now()}
			if err := s.store.UpsertCrewJobSeat(ctx, seat); err != nil {
				return err
			}
		}
		claim, err = s.claimPen(ctx, fresh, seat)
		return err
	})
	if err != nil {
		claim.drop()
	} else {
		err = s.deliverHandoff(ctx, job, crew, target, callerID, claim, input)
		s.finishClaim(ctx, claim, err)
	}
	if err != nil && !seated {
		s.logFailure("remove unstarted seat", job.ID, s.store.DeleteUnstartedCrewJobSeat(ctx, job.ID, target.ID))
	}
	return err
}

func (s *Service) deliverHandoff(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember, target domain.CrewMember, callerID string, claim penClaim, input HandoffInput) error {
	authorKind, senderName := domain.CrewAuthorUser, "User"
	if callerID != "" {
		authorKind, senderName = domain.CrewAuthorMember, crewMemberName(crew, callerID)
	}
	note := cmp.Or(strings.TrimSpace(input.Note), fmt.Sprintf("Handed the pen to @%s.", target.Name))
	msg, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:            s.newID("msg"),
		JobID:         job.ID,
		AuthorKind:    authorKind,
		AuthorID:      callerID,
		Kind:          domain.CrewMessageHandoff,
		Text:          note,
		Mentions:      []string{target.ID},
		HandoffToID:   target.ID,
		HandoffTaskID: strings.TrimSpace(input.TaskID),
		CreatedAt:     s.now(),
	}, 0, 0)
	if err != nil {
		return err
	}
	text := joinQueued(claim.items, formatHandoff(job, msg.Sequence, senderName, note))
	err = s.sendTurn(ctx, job, crew, claim.seat, text, text, domain.CrewRelayClientMessageID(msg.ID, target.ID), ports.MessageDeliveryOptions{
		SenderSessionID: string(input.CallerSession),
		SenderName:      senderName,
		AuthoredByUser:  callerID == "",
	})
	if err != nil {
		s.postDeliveryFailure(ctx, job.ID, target.Name, err, fmt.Sprintf("The pen did not move to @%s: %v.", target.Name, err))
	}
	return err
}

// stopPenHolder ends the holder's turn before someone else moves its pen, so two writers never edit at once.
func (s *Service) stopPenHolder(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember) error {
	name := crewMemberName(crew, job.Pen)
	if s.isBusy(job.ID, job.Pen) {
		return apierr.Conflict("CREW_PEN_ACTIVE", fmt.Sprintf("%s is just starting. Try again in a moment", name), nil)
	}
	seat, _ := job.SeatFor(job.Pen)
	stopped, err := s.stopTurn(ctx, seat)
	if err != nil {
		return apierr.Conflict("CREW_PEN_ACTIVE", fmt.Sprintf("AO could not stop %s, who has the pen: %v", name, err), nil)
	}
	if stopped {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Stopped @%s to move the pen.", name), s.now())
	}
	return nil
}

// claimPenOrQueue gives the seat the pen, or queues text while another member has it or AO cannot tell. It refreshes job and seat.
func (s *Service) claimPenOrQueue(ctx context.Context, job *domain.CrewJob, seat *domain.CrewJobSeat, text string) (claim penClaim, queued bool, err error) {
	fresh, err := s.editPen(ctx, job.ID, func(fresh *domain.CrewJob) (err error) {
		if latest, seated := fresh.SeatFor(seat.MemberID); seated {
			*seat = latest
		}
		if taken, err := s.penTaken(ctx, *fresh, seat.MemberID); err != nil || taken {
			queued = true
			fresh.PenQueue = append(fresh.PenQueue, domain.CrewPenQueueItem{ID: s.newID("pen"), MemberID: seat.MemberID, Message: strings.TrimSpace(text)})
			return s.reopenSeat(ctx, *seat)
		}
		claim, err = s.claimPen(ctx, fresh, *seat)
		return err
	})
	if err != nil {
		claim.drop()
		return penClaim{}, false, err
	}
	*job = fresh
	return claim, queued, nil
}

// penTaken reports a pen memberID may not use now: another live member has it, or a handoff or merge is under way.
func (s *Service) penTaken(ctx context.Context, job domain.CrewJob, memberID string) (bool, error) {
	if s.isBusy(job.ID, "") {
		return true, nil
	}
	if job.Pen == "" || job.Pen == memberID {
		return false, nil
	}
	return s.penHolderAlive(ctx, job)
}

// penHolderAlive reports a holder that works or can still work. An error means nobody may take the pen from it.
func (s *Service) penHolderAlive(ctx context.Context, job domain.CrewJob) (bool, error) {
	if s.isBusy(job.ID, job.Pen) {
		return true, nil
	}
	seat, seated := job.SeatFor(job.Pen)
	if !seated || seat.CompletedAt != nil || seat.SessionID == "" {
		return false, nil
	}
	rec, found, err := s.store.GetSession(ctx, seat.SessionID)
	if err != nil {
		return false, err
	}
	if !found || rec.IsTerminated || rec.ProvisionState == domain.SessionProvisionFailed {
		return false, nil
	}
	if rec.Activity.State != domain.ActivityExited || rec.HibernatedAt != nil {
		return true, nil
	}
	// AO may have lost only its connection, while the agent goes on with the turn.
	return s.store.SessionHasRunningTurn(ctx, seat.SessionID)
}

// deliverRoomTurnWithPen delivers a room turn, or queues it while another member has the pen it needs.
func (s *Service) deliverRoomTurnWithPen(
	ctx context.Context,
	job *domain.CrewJob,
	crew []domain.CrewMember,
	seat domain.CrewJobSeat,
	deliveryText, dedupeKey string,
	msgSeq int64,
	opts ports.MessageDeliveryOptions,
) (err error) {
	running := job.Phase == domain.CrewJobPhaseRunning
	if seat.SessionID == "" {
		if !running && seat.MemberID != domain.CrewCaptainID && seat.MemberID != domain.CrewPMID {
			return nil // The kickoff sends what the room told this member before.
		}
		if job.PausedAt != nil && !opts.AuthoredByUser {
			return refuseWhilePaused(*job, domain.SessionID(opts.SenderSessionID))
		}
	}
	claim := penClaim{seat: seat}
	if running && needsPen(*job, crew, seat.MemberID) {
		var queued bool
		if claim, queued, err = s.claimPenOrQueue(ctx, job, &seat, deliveryText); err != nil {
			return err
		}
		if queued {
			if job.PausedAt != nil && opts.AuthoredByUser {
				s.postPenWait(ctx, *job, crew, seat.MemberID)
			}
			return nil
		}
	} else if err := s.reopenSeat(ctx, seat); err != nil {
		return err
	}
	defer func() { s.finishClaim(ctx, claim, err) }()
	// A notice only points at the room, which does not hold messages queued for the pen.
	if seat.SessionID != "" && len(claim.items) == 0 && s.busyNotifier != nil && msgSeq > 0 {
		handled, err := s.busyNotifier.NotifyBusyCrewMember(ctx, seat.SessionID, msgSeq)
		if err != nil && handled {
			return errors.Errorf("%w: %w", errTurnRecorded, err)
		}
		if err != nil || handled {
			return err
		}
	}
	text := joinQueued(claim.items, deliveryText)
	if seat.MemberID == domain.CrewCaptainID {
		live := *job
		live.Seats = slices.Clone(job.Seats)
		s.hydrateDerivedJobSeats(ctx, &live, crew)
		text = formatLiveCrewStateHeader(live, crew, s.now()) + "\n" + text
	}
	prompt := text
	if job.PausedAt != nil {
		prompt = ""
	}
	return s.sendTurn(ctx, *job, crew, seat, prompt, text, dedupeKey, opts)
}

// sendTurn starts a member with prompt, or sends text to the chat it has. Without a prompt, text follows as its own turn.
func (s *Service) sendTurn(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember, seat domain.CrewJobSeat, prompt, text, clientMessageID string, opts ports.MessageDeliveryOptions) error {
	if seat.SessionID == "" {
		earlier, err := s.messagesBeforeApproval(ctx, job, crew, seat.MemberID)
		if err != nil {
			return err
		}
		text += earlier
		if prompt != "" {
			prompt += earlier
		}
		sessionID, started, err := s.spawnJobMember(ctx, job.ProjectID, job.ID, crew, seat.MemberID, seat.Position, prompt)
		if err != nil || (started && prompt != "") {
			return err
		}
		seat.SessionID = sessionID
	}
	return s.relayTurn(ctx, seat.SessionID, text, clientMessageID, opts)
}

// relayTurn sends a turn to a member. An error wrapping errTurnRecorded means the chat has it, so it must not be sent again.
func (s *Service) relayTurn(ctx context.Context, sessionID domain.SessionID, text, clientMessageID string, opts ports.MessageDeliveryOptions) error {
	if s.relay == nil {
		return nil
	}
	s.resumeIfExited(ctx, sessionID)
	turnID, err := s.relay.RelaySessionChatTurn(ctx, sessionID, text, clientMessageID, opts)
	if err != nil && turnID != "" {
		return errors.Errorf("%w: %w", errTurnRecorded, err)
	}
	return err
}

// postPenWait tells the room once whom a member waits for.
func (s *Service) postPenWait(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember, memberID string) {
	after := ""
	if job.PausedAt != nil {
		after = ", after the crew resumes"
	}
	text := fmt.Sprintf("@%s will answer once @%s hands over the pen%s.", crewMemberName(crew, memberID), crewMemberName(crew, job.Pen), after)
	if s.notePenWait(job.ID, memberID, text) {
		s.postSystemMessage(ctx, job.ID, text, s.now())
	}
}

// settlePen gives a free or abandoned pen to the next writer with waiting messages, in the job's queue or its own chat.
// Call it after anything that may free the pen. A holder in waking keeps the pen while its session can restart.
func (s *Service) settlePen(ctx context.Context, jobID string, crew []domain.CrewMember, waking ...string) {
	ctx = context.WithoutCancel(ctx)
	for {
		job, claim, stopped, err := s.nextPenHolder(ctx, jobID, crew, waking)
		if err != nil {
			s.logFailure("settle pen", jobID, err)
			return
		}
		if stopped != "" {
			s.postSystemMessage(ctx, jobID, fmt.Sprintf("@%s stopped while it had the pen, so AO released it.", crewMemberName(crew, stopped)), s.now())
		}
		if claim.release == nil {
			if job.Pen == "" {
				s.sendHeldTurns(ctx, job, crew)
			}
			return
		}
		text := joinQueued(claim.items)
		err = s.sendTurn(ctx, job, crew, claim.seat, text, text, penQueueKey(claim.items), ports.MessageDeliveryOptions{SenderName: "Crew"})
		s.finishClaim(ctx, claim, err)
		if err == nil {
			continue // A member that already finished passes the pen on.
		}
		name := crewMemberName(crew, claim.seat.MemberID)
		s.postDeliveryFailure(ctx, jobID, name, err, fmt.Sprintf("Could not pass the pen to @%s (%v). Its waiting messages are kept; mention @%s here to retry.", name, err, name))
		if errors.Is(err, errTurnRecorded) {
			return
		}
	}
}

// nextPenHolder claims the pen for the member whose waiting messages can go out now. stopped names a holder that lost it because its agent ended.
func (s *Service) nextPenHolder(ctx context.Context, jobID string, crew []domain.CrewMember, waking []string) (job domain.CrewJob, claim penClaim, stopped string, err error) {
	job, err = s.editPen(ctx, jobID, func(job *domain.CrewJob) error {
		if !penMoves(*job) || s.isBusy(job.ID, "") {
			return nil
		}
		holderOnly := false
		if job.Pen != "" {
			alive, err := s.penHolderAlive(ctx, *job)
			if err != nil {
				return err
			}
			holder, _ := job.SeatFor(job.Pen)
			holderOnly = alive || (slices.Contains(waking, job.Pen) && s.seatCanRun(ctx, holder))
			switch {
			case holderOnly && s.isBusy(job.ID, job.Pen):
				return nil
			case !holderOnly:
				if holder.SessionID != "" && holder.CompletedAt == nil {
					stopped = job.Pen
				}
				job.Pen = ""
			}
		}
		for _, item := range job.PenQueue {
			if holderOnly && item.MemberID != job.Pen {
				continue
			}
			seat, seated := job.SeatFor(item.MemberID)
			if !seated || !needsPen(*job, crew, item.MemberID) || s.isStalled(job.ID, item.MemberID) || (item.ID != "" && s.isBusy(job.ID, item.ID)) {
				continue
			}
			var err error
			claim, err = s.claimPen(ctx, job, seat)
			return err
		}
		return nil
	})
	if err != nil {
		claim.drop()
		return job, penClaim{}, "", err
	}
	return job, claim, stopped, nil
}

func penMoves(job domain.CrewJob) bool {
	return job.Phase == domain.CrewJobPhaseRunning && job.PausedAt == nil
}

// sendHeldTurns lets the writers' chats, or only those of memberIDs, send what waited for the pen; the first to start takes it.
func (s *Service) sendHeldTurns(ctx context.Context, job domain.CrewJob, crew []domain.CrewMember, memberIDs ...string) {
	if s.pauser == nil || !penMoves(job) {
		return
	}
	ctx = context.WithoutCancel(ctx)
	for _, seat := range job.Seats {
		if (len(memberIDs) > 0 && !slices.Contains(memberIDs, seat.MemberID)) || !needsPen(job, crew, seat.MemberID) ||
			s.isStalled(job.ID, seat.MemberID) || !s.seatCanRun(ctx, seat) {
			continue
		}
		if err := s.pauser.ResumeSession(ctx, seat.SessionID); err != nil {
			s.setStalled(job.ID, seat.MemberID)
			s.postSystemMessage(ctx, job.ID, fmt.Sprintf("The pen is free, but AO could not send the messages waiting in @%s's chat: %v. Retry them there.", crewMemberName(crew, seat.MemberID), err), s.now())
		}
	}
}

// penSeat returns the seat and crew of a session that needs the job's pen for a turn. A fork shares a member's crew seat but not its place on the job.
func (s *Service) penSeat(ctx context.Context, job domain.CrewJob, memberID string, sessionID domain.SessionID) (seat domain.CrewJobSeat, crew []domain.CrewMember, needs bool, err error) {
	seat, seated := job.SeatFor(memberID)
	if job.Phase != domain.CrewJobPhaseRunning || !seated || seat.SessionID != sessionID {
		return seat, nil, false, nil
	}
	crew, err = s.List(ctx, job.ProjectID)
	return seat, crew, err == nil && needsPen(job, crew, memberID), err
}

// WaitsForPen reports a member whose chat may not start a turn now; asked tells the room that the user's message waits.
func (s *Service) WaitsForPen(ctx context.Context, sessionID domain.SessionID, asked bool) (bool, error) {
	memberID, jobID, found, err := s.store.CrewSeatDetails(ctx, sessionID)
	if err != nil || !found || jobID == "" {
		return false, err
	}
	job, found, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil || !found {
		return false, err
	}
	_, crew, needs, err := s.penSeat(ctx, job, memberID, sessionID)
	if err != nil || !needs {
		return false, err
	}
	waits, err := s.penTaken(ctx, job, memberID)
	if waits && asked {
		s.postPenWait(ctx, job, crew, memberID)
	}
	return waits, err
}

// TakePen claims a free pen for a turn a member's chat is about to start; taken asks the chat to call ReturnPen if the turn does not start.
func (s *Service) TakePen(ctx context.Context, sessionID domain.SessionID) (allowed, taken bool, err error) {
	memberID, jobID, found, err := s.store.CrewSeatDetails(ctx, sessionID)
	if err != nil || !found || jobID == "" {
		return err == nil, false, err
	}
	allowed = true
	messagesWait := false
	var crew []domain.CrewMember
	job, err := s.editPen(ctx, jobID, func(job *domain.CrewJob) error {
		seat, members, needs, err := s.penSeat(ctx, *job, memberID, sessionID)
		if err != nil || !needs {
			return err
		}
		waits, err := s.penTaken(ctx, *job, memberID)
		if err != nil || waits {
			allowed = false
			return err
		}
		if err := s.reopenSeat(ctx, seat); err != nil {
			return err
		}
		crew = members
		taken = s.keepReturnedPen(sessionID) || job.Pen != memberID
		job.Pen = memberID
		s.forgetPenWait(job.ID, memberID)
		messagesWait = slices.ContainsFunc(job.PenQueue, func(item domain.CrewPenQueueItem) bool { return item.MemberID == memberID })
		return nil
	})
	if errors.Is(err, errJobMissing) {
		return true, false, nil
	}
	if err != nil {
		return false, false, err
	}
	if messagesWait {
		// The chat is locked while it asks for the pen, so its room messages follow this turn.
		go s.settlePen(context.WithoutCancel(ctx), job.ID, crew)
	}
	return allowed, taken, nil
}

// ReturnPen frees a pen TakePen claimed for a turn that did not start, unless the member starts another turn first.
func (s *Service) ReturnPen(sessionID domain.SessionID) {
	s.mu.Lock()
	s.returnedPens[sessionID] = true
	s.mu.Unlock()
	go func() {
		ctx := s.bgCtx
		memberID, jobID, found, err := s.store.CrewSeatDetails(ctx, sessionID)
		if err != nil || !found || jobID == "" {
			s.logFailure("return pen", jobID, err)
			return
		}
		returned := false
		job, err := s.editPen(ctx, jobID, func(job *domain.CrewJob) error {
			if s.keepReturnedPen(sessionID) && job.Pen == memberID && !s.isBusy(job.ID, memberID) {
				job.Pen, returned = "", true
			}
			return nil
		})
		s.logFailure("return pen", jobID, err)
		if err != nil || !returned {
			return
		}
		s.setStalled(jobID, memberID)
		if crew, err := s.List(ctx, job.ProjectID); err == nil {
			s.settlePen(ctx, jobID, crew)
		}
	}()
}

// keepReturnedPen reports, once, a pen that ReturnPen has not freed yet.
func (s *Service) keepReturnedPen(sessionID domain.SessionID) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	returned := s.returnedPens[sessionID]
	delete(s.returnedPens, sessionID)
	return returned
}

// MemberStopped passes on the pen of a member whose agent ended, unless it is back within the grace period.
func (s *Service) MemberStopped(sessionID domain.SessionID) {
	if s.isBusy("stopped", string(sessionID)) {
		return
	}
	done := s.markBusy("stopped", string(sessionID))
	go func() {
		defer done()
		ctx := s.bgCtx
		memberID, jobID, found, err := s.store.CrewSeatDetails(ctx, sessionID)
		if err != nil || !found || jobID == "" {
			return
		}
		job, found, err := s.store.GetCrewJob(ctx, jobID)
		if err != nil || !found || job.Pen != memberID {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(s.penStopGrace):
		}
		if crew, err := s.List(ctx, job.ProjectID); err == nil {
			s.settlePen(ctx, jobID, crew)
		}
	}()
}

// SettleAfterStart passes on pens that a restart left with members whose agents did not come back.
func (s *Service) SettleAfterStart() {
	go func() {
		ctx := s.bgCtx
		select {
		case <-ctx.Done():
			return
		case <-time.After(s.penStopGrace):
		}
		ids, err := s.store.ListRunningCrewJobIDs(ctx)
		s.logFailure("list running jobs", "", err)
		for _, jobID := range ids {
			s.logFailure("settle pen after start", jobID, s.settleWaiting(ctx, jobID))
		}
	}()
}

// settleWaiting settles a job's pen if a member waits for it.
func (s *Service) settleWaiting(ctx context.Context, jobID string) error {
	job, found, err := s.store.GetCrewJob(ctx, jobID)
	if err != nil || !found {
		return err
	}
	held, err := s.store.CrewSessionsWithHeldTurns(ctx, job.ProjectID, jobID)
	if err != nil || (len(held) == 0 && len(job.PenQueue) == 0) {
		return err
	}
	crew, err := s.List(ctx, job.ProjectID)
	if err != nil {
		return err
	}
	s.settlePen(ctx, jobID, crew)
	return nil
}

func busyKey(jobID, what string) string { return jobID + "\x00" + what }

// markBusy keeps others off until the returned func runs. what is a member being started or sent a turn, a queued message
// on its way, or "" for the job's whole pen.
func (s *Service) markBusy(jobID, what string) func() {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.markBusyLocked(busyKey(jobID, what))
}

// claimBusy is markBusy for one caller at a time; free is false while someone else has the mark.
func (s *Service) claimBusy(jobID, what string) (release func(), free bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := busyKey(jobID, what)
	if s.busy[key] > 0 {
		return nil, false
	}
	return s.markBusyLocked(key), true
}

func (s *Service) markBusyLocked(key string) func() {
	s.busy[key]++
	return sync.OnceFunc(func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.busy[key]--
		if s.busy[key] == 0 {
			delete(s.busy, key)
		}
	})
}

func (s *Service) isBusy(jobID, what string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.busy[busyKey(jobID, what)] > 0
}

// setStalled stops AO from offering the pen to a member again until the user or a finished member moves the job on.
func (s *Service) setStalled(jobID, memberID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stalled[jobID] == nil {
		s.stalled[jobID] = make(map[string]bool)
	}
	s.stalled[jobID][memberID] = true
}

func (s *Service) isStalled(jobID, memberID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.stalled[jobID][memberID]
}

func (s *Service) clearStalled(jobID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.stalled, jobID)
}

// notePenWait reports whether text is new for the member since it last had the pen.
func (s *Service) notePenWait(jobID, memberID, text string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.penWaits[jobID] == nil {
		s.penWaits[jobID] = make(map[string]string)
	}
	if s.penWaits[jobID][memberID] == text {
		return false
	}
	s.penWaits[jobID][memberID] = text
	return true
}

func (s *Service) forgetPenWait(jobID, memberID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.penWaits[jobID], memberID)
}
