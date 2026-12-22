// Fork addition (Crew). Automatic callWhen pre-selection on job creation and
// Captain-driven mid-job member call-in (`ao crew call`).
package crew

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// CallMemberInput adds or activates one crew member on an open job.
type CallMemberInput struct {
	MemberID      string
	Note          string
	Standby       bool
	CallerSession domain.SessionID
}

// CallMember lets the Captain (or user) activate a standby member or bring a
// new roster member onto an open job. Calling an already-active member is
// idempotent (and forwards any note to it).
func (s *Service) CallMember(ctx context.Context, projectID domain.ProjectID, jobID string, input CallMemberInput) (domain.CrewJob, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	unlock := s.lockPosts(jobID)
	defer unlock()
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Job is closed", nil)
	}
	if err := s.requireCaptainOrUser(ctx, job, input.CallerSession, "Only the Captain or user can call members onto a job"); err != nil {
		return domain.CrewJob{}, err
	}
	if err := refuseWhilePaused(job, input.CallerSession); err != nil {
		return domain.CrewJob{}, err
	}

	target, ok := domain.FindCrewMember(crew, input.MemberID)
	if !ok {
		return domain.CrewJob{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", input.MemberID))
	}

	existingSeat, hasExisting := job.SeatFor(target.ID)
	var existing *domain.CrewJobSeat
	if hasExisting {
		existing = &existingSeat
	}

	now := s.now()
	note := strings.TrimSpace(input.Note)
	pos := len(job.Seats)
	if existing != nil {
		pos = existing.Position
	}

	seat := domain.CrewJobSeat{
		JobID:        job.ID,
		MemberID:     target.ID,
		Position:     pos,
		Standby:      input.Standby,
		CalledReason: "called by Captain",
		CreatedAt:    now,
	}
	if existing != nil {
		seat.SessionID = existing.SessionID
		seat.SplitBranch = existing.SplitBranch
		seat.SplitWorktreePath = existing.SplitWorktreePath
		seat.SplitMerged = existing.SplitMerged
		if existing.CalledReason != "" {
			seat.CalledReason = existing.CalledReason
		}
		// Never demote an already-active member back to standby.
		if !existing.Standby && existing.SessionID != "" {
			seat.Standby = false
		}
	}
	ctx = context.WithoutCancel(ctx)
	if err := s.store.UpsertCrewJobSeat(ctx, seat); err != nil {
		return domain.CrewJob{}, err
	}
	if existing != nil {
		seat.CompletedAt, seat.DoneNote = existing.CompletedAt, existing.DoneNote
	}

	// Log the call-in in the room.
	authorKind := domain.CrewAuthorUser
	authorID := ""
	senderName := "User"
	if input.CallerSession != "" {
		authorKind = domain.CrewAuthorMember
		authorID = domain.CrewCaptainID
		senderName = "Captain"
	}
	postText := fmt.Sprintf("Called in @%s.", target.Name)
	if note != "" {
		postText = fmt.Sprintf("Called in @%s: %s", target.Name, note)
	}
	msg, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: authorKind,
		AuthorID:   authorID,
		Kind:       domain.CrewMessagePost,
		Text:       postText,
		Mentions:   []string{target.ID},
		CreatedAt:  now,
	}, 0, 0)
	if err != nil {
		return domain.CrewJob{}, err
	}

	unlock()

	// If the job is running and this isn't a standby-only seat, spawn or notify now.
	if job.Phase == domain.CrewJobPhaseRunning && !seat.Standby {
		deliveryText := formatRoomDelivery(job.ID, msg.Sequence, senderName, postText)
		s.clearStalled(job.ID)
		if err := s.deliverRoomTurnWithPen(ctx, &job, crew, seat, deliveryText, domain.CrewRelayClientMessageID(msg.ID, target.ID), msg.Sequence, ports.MessageDeliveryOptions{
			SenderSessionID: string(input.CallerSession),
			SenderName:      senderName,
			AuthoredByUser:  input.CallerSession == "",
		}); err != nil {
			if existing == nil {
				s.logFailure("remove unstarted seat", job.ID, s.store.DeleteUnstartedCrewJobSeat(ctx, job.ID, target.ID))
			} else if existing.SessionID == "" {
				s.logFailure("restore standby seat", job.ID, s.store.UpsertCrewJobSeat(ctx, *existing))
			}
			s.postDeliveryFailure(ctx, job.ID, target.Name, err, fmt.Sprintf("@%s was called in but could not start: %v. Call @%s again to retry.", target.Name, err, target.Name))
			s.settlePen(ctx, job.ID, crew)
			return domain.CrewJob{}, err
		}
		s.settlePen(ctx, job.ID, crew)
	}

	return s.GetJob(ctx, projectID, job.ID)
}
