// Fork addition (Crew). The Pen & handoffs: serializes non-split writers on a
// job's shared checkout so only one writer edits at a time while readers and
// split-worktree writers work concurrently without waiting.
package crew

import (
	"context"
	"fmt"
	"strings"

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

// Handoff transfers the pen to ToMemberID, posts a handoff message in the room,
// spawns the target if on standby, and delivers any queued messages for it.
func (s *Service) Handoff(ctx context.Context, projectID domain.ProjectID, jobID string, input HandoffInput) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if job.Phase != domain.CrewJobPhaseRunning {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_PHASE_INVALID", fmt.Sprintf("Cannot hand off the pen while job is %s", job.Phase), nil)
	}

	callerMemberID := ""
	authorKind := domain.CrewAuthorUser
	senderName := "User"
	if input.CallerSession != "" {
		memberID, seatJobID, found, err := s.store.CrewSeatDetails(ctx, input.CallerSession)
		if err != nil {
			return domain.CrewJob{}, err
		}
		if !found || seatJobID != job.ID {
			return domain.CrewJob{}, apierr.Forbidden("CREW_NOT_ON_JOB", "Session does not belong to this crew job")
		}
		if memberID != domain.CrewCaptainID && job.Pen != "" && job.Pen != memberID {
			return domain.CrewJob{}, apierr.Conflict("CREW_PEN_NOT_HELD", fmt.Sprintf("You do not hold the pen (currently held by %s)", job.Pen), nil)
		}
		callerMemberID = memberID
		authorKind = domain.CrewAuthorMember
		if m, ok := domain.CrewMemberByID(crew, memberID); ok {
			senderName = m.Name
		} else {
			senderName = memberID
		}
	}

	target, ok := domain.FindCrewMember(crew, input.ToMemberID)
	if !ok {
		return domain.CrewJob{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", input.ToMemberID))
	}
	if target.Access != domain.CrewAccessWrites {
		return domain.CrewJob{}, apierr.Invalid("CREW_PEN_TARGET_READONLY", fmt.Sprintf("%s is read-only and does not need the pen", target.Name), nil)
	}

	// Find or create the target's seat.
	var targetSeat *domain.CrewJobSeat
	for i := range job.Seats {
		if job.Seats[i].MemberID == target.ID {
			targetSeat = &job.Seats[i]
			break
		}
	}
	if targetSeat == nil {
		seat := domain.CrewJobSeat{
			JobID:     job.ID,
			MemberID:  target.ID,
			Position:  len(job.Seats),
			CreatedAt: s.now(),
		}
		if err := s.store.UpsertCrewJobSeat(ctx, seat); err != nil {
			return domain.CrewJob{}, err
		}
		job.Seats = append(job.Seats, seat)
		targetSeat = &job.Seats[len(job.Seats)-1]
	}

	// Drain queued messages addressed to target, preserving others in FIFO order.
	var toDeliver []string
	remaining := make([]domain.CrewPenQueueItem, 0, len(job.PenQueue))
	for _, item := range job.PenQueue {
		if item.MemberID == target.ID {
			toDeliver = append(toDeliver, item.Message)
		} else {
			remaining = append(remaining, item)
		}
	}
	now := s.now()
	if err := s.store.UpdateCrewJobPen(ctx, job.ID, target.ID, remaining, now); err != nil {
		return domain.CrewJob{}, err
	}

	note := strings.TrimSpace(input.Note)
	if note == "" {
		note = fmt.Sprintf("Handed the pen to @%s.", target.Name)
	}
	msg, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:            s.newID("msg"),
		JobID:         job.ID,
		AuthorKind:    authorKind,
		AuthorID:      callerMemberID,
		Kind:          domain.CrewMessageHandoff,
		Text:          note,
		Mentions:      []string{target.ID},
		HandoffToID:   target.ID,
		HandoffTaskID: strings.TrimSpace(input.TaskID),
		CreatedAt:     now,
	}, 0, 0)
	if err != nil {
		return domain.CrewJob{}, err
	}

	// Build delivery text combining any queued messages plus the handoff note.
	parts := append(toDeliver, fmt.Sprintf("[Crew handoff · job %s · #%d · from %s]\nYou now hold the pen on branch %s.\n%s\n\nCommit your work on %s and pass the pen with `ao crew handoff <next>` when done.", job.ID, msg.Sequence, senderName, job.Branch, note, job.Branch))
	combined := strings.Join(parts, "\n\n---\n\n")

	if targetSeat.SessionID == "" {
		_, _ = s.spawnJobMember(ctx, projectID, job.ID, crew, target.ID, targetSeat.Position, combined)
	} else if s.relay != nil {
		_, _ = s.relay.RelaySessionChatTurn(ctx, targetSeat.SessionID, combined, msg.ID+":"+target.ID, ports.MessageDeliveryOptions{
			SenderSessionID: string(input.CallerSession),
			SenderName:      senderName,
			AuthoredByUser:  input.CallerSession == "",
		})
	}

	return s.GetJob(ctx, projectID, job.ID)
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
	opts ports.MessageDeliveryOptions,
) {
	member, ok := domain.CrewMemberByID(crew, seat.MemberID)
	isSharedWriter := ok && member.Access == domain.CrewAccessWrites && seat.SplitBranch == ""

	if isSharedWriter && job.Phase == domain.CrewJobPhaseRunning {
		holder := job.Pen
		if holder != "" && holder != seat.MemberID && s.penHolderAlive(ctx, *job, holder) {
			// Another live writer holds the pen: enqueue and wait.
			job.PenQueue = append(job.PenQueue, domain.CrewPenQueueItem{
				MemberID: seat.MemberID,
				Message:  deliveryText,
			})
			_ = s.store.UpdateCrewJobPen(ctx, job.ID, holder, job.PenQueue, s.now())
			return
		}
		if holder != seat.MemberID {
			job.Pen = seat.MemberID
			_ = s.store.UpdateCrewJobPen(ctx, job.ID, seat.MemberID, job.PenQueue, s.now())
		}
	}

	if seat.SessionID == "" {
		if job.Phase != domain.CrewJobPhaseRunning && seat.MemberID != domain.CrewCaptainID && seat.MemberID != "pm" {
			return
		}
		_, _ = s.spawnJobMember(ctx, projectID, job.ID, crew, seat.MemberID, seat.Position, deliveryText)
		return
	}
	if s.relay == nil {
		return
	}
	_, _ = s.relay.RelaySessionChatTurn(ctx, seat.SessionID, deliveryText, dedupeKey, opts)
}

// releasePenAndDrain releases the pen held by memberID and hands it to the
// first queued writer, if any.
func (s *Service) releasePenAndDrain(ctx context.Context, projectID domain.ProjectID, job domain.CrewJob, crew []domain.CrewMember, memberID string) {
	if job.Pen != memberID {
		return
	}
	if len(job.PenQueue) == 0 {
		_ = s.store.UpdateCrewJobPen(ctx, job.ID, "", nil, s.now())
		return
	}
	nextID := job.PenQueue[0].MemberID
	var toDeliver []string
	remaining := make([]domain.CrewPenQueueItem, 0, len(job.PenQueue))
	for _, item := range job.PenQueue {
		if item.MemberID == nextID {
			toDeliver = append(toDeliver, item.Message)
		} else {
			remaining = append(remaining, item)
		}
	}
	_ = s.store.UpdateCrewJobPen(ctx, job.ID, nextID, remaining, s.now())

	combined := strings.Join(toDeliver, "\n\n---\n\n")
	for _, seat := range job.Seats {
		if seat.MemberID != nextID {
			continue
		}
		if seat.SessionID == "" {
			_, _ = s.spawnJobMember(ctx, projectID, job.ID, crew, nextID, seat.Position, combined)
		} else if s.relay != nil {
			_, _ = s.relay.RelaySessionChatTurn(ctx, seat.SessionID, combined, fmt.Sprintf("pen-drain:%s:%d", nextID, s.now().UnixNano()), ports.MessageDeliveryOptions{
				SenderName: "Crew",
			})
		}
		break
	}
}

func (s *Service) penHolderAlive(ctx context.Context, job domain.CrewJob, holderID string) bool {
	for _, seat := range job.Seats {
		if seat.MemberID != holderID {
			continue
		}
		if seat.CompletedAt != nil {
			return false
		}
		if seat.SessionID == "" {
			return true
		}
		rec, ok, err := s.store.GetSession(ctx, seat.SessionID)
		if err != nil || !ok {
			return false
		}
		return !rec.IsTerminated && rec.ProvisionState != domain.SessionProvisionFailed && rec.Activity.State != domain.ActivityExited
	}
	return false
}
