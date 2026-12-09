// Fork addition (Crew). Shared job room: monotonic messages, @mention / @all
// relay via service/chat, standby wake, rate limiting, 60s repeat suppression,
// and per-job agent message budget.
package crew

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// PostInput is one message posted to a job's room.
type PostInput struct {
	Text          string
	Mentions      []string
	MentionAll    bool
	Kind          domain.CrewMessageKind
	CallerSession domain.SessionID
}

// PostResult is the stored (or deduplicated) room message.
type PostResult struct {
	Message    domain.CrewRoomMessage
	Suppressed bool
}

// ListRoom returns a job's room messages strictly after afterSequence, oldest first.
func (s *Service) ListRoom(ctx context.Context, projectID domain.ProjectID, jobID string, afterSequence int64) ([]domain.CrewRoomMessage, error) {
	if _, err := s.GetJob(ctx, projectID, jobID); err != nil {
		return nil, err
	}
	if afterSequence < 0 {
		afterSequence = 0
	}
	return s.store.ListCrewMessagesAfter(ctx, jobID, afterSequence)
}

// PostMessage records a room message and wakes only the addressed members.
func (s *Service) PostMessage(ctx context.Context, projectID domain.ProjectID, jobID string, input PostInput) (PostResult, error) {
	crew, err := s.List(ctx, projectID)
	if err != nil {
		return PostResult{}, err
	}
	job, err := s.GetJob(ctx, projectID, jobID)
	if err != nil {
		return PostResult{}, err
	}
	// Closed jobs reject new posts (settled decision).
	if !domain.IsOpenCrewJob(job.Phase) {
		return PostResult{}, apierr.Conflict("CREW_JOB_CLOSED", "Job is closed; start a follow-up job", nil)
	}

	text := strings.TrimSpace(input.Text)
	if text == "" {
		return PostResult{}, apierr.Invalid("CREW_MESSAGE_EMPTY", "Message text is required", nil)
	}
	if utf8.RuneCountInString(text) > domain.MaxCrewRoomMessageLength {
		return PostResult{}, apierr.Invalid("CREW_MESSAGE_TOO_LONG", fmt.Sprintf("Message must be %d characters or fewer", domain.MaxCrewRoomMessageLength), nil)
	}

	authorKind := domain.CrewAuthorUser
	authorID := ""
	senderName := "User"
	if input.CallerSession != "" {
		memberID, seatJobID, found, err := s.store.CrewSeatDetails(ctx, input.CallerSession)
		if err != nil {
			return PostResult{}, err
		}
		if !found || seatJobID != job.ID {
			return PostResult{}, apierr.Forbidden("CREW_NOT_ON_JOB", "Session does not belong to this crew job")
		}
		authorKind = domain.CrewAuthorMember
		authorID = memberID
		if m, ok := domain.CrewMemberByID(crew, memberID); ok {
			senderName = m.Name
		} else {
			senderName = memberID
		}
	}

	now := s.now()
	isAgent := authorKind == domain.CrewAuthorMember

	// Identical repeat suppression within 60 seconds: return 200 with original message,
	// no re-wake, and no budget increment (settled decision).
	if isAgent {
		recent, err := s.store.ListRecentCrewMessagesByAuthor(ctx, job.ID, authorKind, authorID, now.Add(-domain.CrewDuplicateWindow))
		if err != nil {
			return PostResult{}, err
		}
		normalized := normalizeRepeatText(text)
		for _, prev := range recent {
			if normalizeRepeatText(prev.Text) == normalized {
				return PostResult{Message: prev, Suppressed: true}, nil
			}
		}

		// Per-sender rate limit (token bucket: 6/min, burst 3).
		if !s.allowRate(job.ID, authorID, now) {
			return PostResult{}, apierr.TooManyRequests("CREW_RATE_LIMITED", "Too many room posts; slow down before posting again")
		}

		// Per-job agent message budget.
		if job.AgentMsgCount >= job.AgentMsgBudget {
			return PostResult{}, apierr.Conflict("CREW_BUDGET_EXCEEDED", fmt.Sprintf("Job reached its %d-message agent budget; wait for the user to post", job.AgentMsgBudget), nil)
		}
	}

	// Merge explicit mention IDs (composer chips / --mention flags) with parsed @mentions.
	parsedMentions, parsedAll := domain.ExtractCrewMentions(text, crew)
	mentionAll := input.MentionAll || parsedAll
	mentions := make([]string, 0, len(input.Mentions)+len(parsedMentions))
	for _, ref := range input.Mentions {
		if m, ok := domain.FindCrewMember(crew, ref); ok && !slices.Contains(mentions, m.ID) {
			mentions = append(mentions, m.ID)
		}
	}
	for _, id := range parsedMentions {
		if !slices.Contains(mentions, id) {
			mentions = append(mentions, id)
		}
	}
	if mentionAll {
		for _, seat := range job.Seats {
			if !seat.Standby && seat.MemberID != authorID && !slices.Contains(mentions, seat.MemberID) {
				mentions = append(mentions, seat.MemberID)
			}
		}
	}

	kind := input.Kind
	if kind == "" {
		kind = domain.CrewMessagePost
	}
	if kind == domain.CrewMessageApproval {
		return PostResult{}, apierr.Forbidden("CREW_APPROVAL_USER_ONLY", "Room posts can never approve a plan")
	}

	agentDelta, budgetDelta := 0, 0
	if isAgent {
		agentDelta = 1
	} else {
		// User posts are always exempt and bump remaining agent budget by +50 (settled decision).
		budgetDelta = domain.CrewUserBudgetBump
	}

	saved, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      job.ID,
		AuthorKind: authorKind,
		AuthorID:   authorID,
		Kind:       kind,
		Text:       text,
		Mentions:   mentions,
		CreatedAt:  now,
	}, agentDelta, budgetDelta)
	if err != nil {
		return PostResult{}, err
	}

	// Soft system warning once at 80% of agent message budget.
	if isAgent && job.AgentMsgBudget > 0 {
		warnThreshold := (job.AgentMsgBudget * domain.CrewBudgetWarnPercent) / 100
		if warnThreshold > 0 && job.AgentMsgCount < warnThreshold && job.AgentMsgCount+1 >= warnThreshold {
			_, _ = s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
				ID:         s.newID("msg"),
				JobID:      job.ID,
				AuthorKind: domain.CrewAuthorSystem,
				Kind:       domain.CrewMessagePost,
				Text:       fmt.Sprintf("Heads up: this job has used %d of %d agent room messages.", job.AgentMsgCount+1, job.AgentMsgBudget),
				CreatedAt:  now,
			}, 0, 0)
		}
	}

	// Deliver only to mentioned members (never sender, never unmentioned idle members).
	s.deliverRoomMessage(ctx, projectID, job, crew, saved, senderName, input.CallerSession, !isAgent)
	return PostResult{Message: saved}, nil
}

func (s *Service) deliverRoomMessage(
	ctx context.Context,
	projectID domain.ProjectID,
	job domain.CrewJob,
	crew []domain.CrewMember,
	msg domain.CrewRoomMessage,
	senderName string,
	senderSession domain.SessionID,
	authoredByUser bool,
) {
	if len(msg.Mentions) == 0 {
		return
	}
	seatByMember := make(map[string]domain.CrewJobSeat, len(job.Seats))
	for _, seat := range job.Seats {
		seatByMember[seat.MemberID] = seat
	}
	deliveryText := fmt.Sprintf("[Crew room · job %s · #%d · from %s]\n%s\n\nReply in the room with `ao crew say`.", job.ID, msg.Sequence, senderName, msg.Text)

	for _, targetID := range msg.Mentions {
		if targetID == msg.AuthorID {
			continue
		}
		seat, seated := seatByMember[targetID]
		if !seated {
			continue
		}
		// Standby member woken on first @mention: activate seat and spawn session.
		if seat.SessionID == "" {
			// Do not spawn non-Captain/PM writers before approval; wait for kickoff.
			if job.Phase != domain.CrewJobPhaseRunning && targetID != domain.CrewCaptainID && targetID != "pm" {
				continue
			}
			sessionID, err := s.spawnJobMember(ctx, projectID, job.ID, crew, targetID, seat.Position, deliveryText)
			if err != nil || sessionID == "" {
				continue
			}
			// Initial spawn already received deliveryText as its opening prompt.
			continue
		}
		if s.relay == nil {
			continue
		}
		_, _ = s.relay.RelaySessionChatTurn(ctx, seat.SessionID, deliveryText, msg.ID+":"+targetID, ports.MessageDeliveryOptions{
			SenderSessionID: string(senderSession),
			SenderName:      senderName,
			AuthoredByUser:  authoredByUser,
		})
	}
}

func (s *Service) allowRate(jobID, authorID string, now time.Time) bool {
	key := jobID + "\x00" + authorID
	s.mu.Lock()
	defer s.mu.Unlock()
	b, ok := s.rateBuckets[key]
	if !ok {
		s.rateBuckets[key] = &rateBucket{tokens: float64(domain.CrewRateLimitBurst - 1), last: now}
		return true
	}
	elapsedMin := now.Sub(b.last).Minutes()
	if elapsedMin > 0 {
		b.tokens += elapsedMin * float64(domain.CrewRateLimitPerMinute)
		if b.tokens > float64(domain.CrewRateLimitBurst) {
			b.tokens = float64(domain.CrewRateLimitBurst)
		}
		b.last = now
	}
	if b.tokens < 1.0 {
		return false
	}
	b.tokens -= 1.0
	return true
}

func normalizeRepeatText(text string) string {
	return strings.ToLower(strings.Join(strings.Fields(text), " "))
}
