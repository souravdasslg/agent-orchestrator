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
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !domain.IsOpenCrewJob(job.Phase) {
		return domain.CrewJob{}, apierr.Conflict("CREW_JOB_CLOSED", "Job is closed", nil)
	}
	if input.CallerSession != "" {
		memberID, seatJobID, found, err := s.store.CrewSeatDetails(ctx, input.CallerSession)
		if err != nil {
			return domain.CrewJob{}, err
		}
		if !found || seatJobID != job.ID || memberID != domain.CrewCaptainID {
			return domain.CrewJob{}, apierr.Forbidden("CREW_CAPTAIN_ONLY", "Only the Captain or user can call members onto a job")
		}
	}

	target, ok := domain.FindCrewMember(crew, input.MemberID)
	if !ok {
		return domain.CrewJob{}, apierr.NotFound("CREW_MEMBER_NOT_FOUND", fmt.Sprintf("The crew has no member %q", input.MemberID))
	}

	var existing *domain.CrewJobSeat
	for i := range job.Seats {
		if job.Seats[i].MemberID == target.ID {
			seatCopy := job.Seats[i]
			existing = &seatCopy
			break
		}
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
		if existing.CalledReason != "" {
			seat.CalledReason = existing.CalledReason
		}
		// Never demote an already-active member back to standby.
		if !existing.Standby && existing.SessionID != "" {
			seat.Standby = false
		}
	}
	if err := s.store.UpsertCrewJobSeat(ctx, seat); err != nil {
		return domain.CrewJob{}, err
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

	// If the job is running and this isn't a standby-only seat, spawn or notify now.
	if job.Phase == domain.CrewJobPhaseRunning && !seat.Standby {
		deliveryText := fmt.Sprintf("[Crew room · job %s · #%d · from %s]\n%s\n\nReply in the room with `ao crew say`.", job.ID, msg.Sequence, senderName, postText)
		s.deliverRoomTurnWithPen(ctx, projectID, &job, crew, seat, deliveryText, msg.ID+":"+target.ID, ports.MessageDeliveryOptions{
			SenderSessionID: string(input.CallerSession),
			SenderName:      senderName,
			AuthoredByUser:  input.CallerSession == "",
		})
	}

	return s.GetJob(ctx, projectID, job.ID)
}
