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
		memberID, err := s.requireSeatOnJob(ctx, input.CallerSession, job.ID)
		if err != nil {
			return PostResult{}, err
		}
		authorKind = domain.CrewAuthorMember
		authorID = memberID
		senderName = crewMemberName(crew, memberID)
	}

	now := s.now()
	isAgent := authorKind == domain.CrewAuthorMember

	// Identical repeat suppression within 60 seconds: return 200 with original message,
	// no re-wake, and no budget increment (settled decision).
	if isAgent {
		if job.PausedAt != nil {
			return PostResult{}, apierr.Conflict("CREW_JOB_PAUSED", "Job is paused; wait for the user to resume", nil)
		}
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
			s.recordBudgetBlocked(job.ID, authorID)
			if s.shouldEmitBudgetNotice(job.ID, job.AgentMsgBudget) {
				s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Crew paused: reached the %d-message agent budget (@%s could not post). Reply in the room or click Resume to add +%d messages.", job.AgentMsgBudget, senderName, domain.CrewUserBudgetBump), now)
			}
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

	// User posts auto-unpause paused jobs and clear any budget-blocked flags.
	if !isAgent {
		unblocked := s.clearBudgetBlocked(job.ID)
		wasPaused := job.PausedAt != nil
		if wasPaused {
			_ = s.store.UpdateCrewJobPausedAt(ctx, job.ID, nil, now)
			job.PausedAt = nil
			s.postSystemMessage(ctx, job.ID, "Crew resumed.", now)
		}
		if len(mentions) == 0 && !mentionAll {
			if _, hasCaptain := job.SeatFor(domain.CrewCaptainID); hasCaptain {
				mentions = append(mentions, domain.CrewCaptainID)
			}
			if wasPaused && job.Phase == domain.CrewJobPhaseRunning {
				mentions = appendActiveSeats(mentions, job, job.Pen)
				mentions = appendActiveSeats(mentions, job, unblocked...)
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
			s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Heads up: this job has used %d of %d agent room messages.", job.AgentMsgCount+1, job.AgentMsgBudget), now)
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
	captainStateHeader := ""
	if msg.AuthorID != domain.CrewCaptainID && slices.Contains(msg.Mentions, domain.CrewCaptainID) {
		s.hydrateDerivedJobSeats(ctx, &job)
		captainStateHeader = formatLiveCrewStateHeader(job, crew, s.now())
	}
	seatByMember := make(map[string]domain.CrewJobSeat, len(job.Seats))
	for _, seat := range job.Seats {
		seatByMember[seat.MemberID] = seat
	}
	baseDeliveryText := formatRoomDelivery(job.ID, msg.Sequence, senderName, msg.Text)

	var failed []string
	for _, targetID := range msg.Mentions {
		if targetID == msg.AuthorID {
			continue
		}
		seat, seated := seatByMember[targetID]
		if !seated {
			continue
		}
		deliveryText := baseDeliveryText
		if targetID == domain.CrewCaptainID {
			deliveryText = captainStateHeader + "\n" + baseDeliveryText
		}
		if err := s.deliverRoomTurnWithPen(ctx, projectID, &job, crew, seat, deliveryText, msg.ID+":"+targetID, ports.MessageDeliveryOptions{
			SenderSessionID: string(senderSession),
			SenderName:      senderName,
			AuthoredByUser:  authoredByUser,
		}); err != nil {
			failed = append(failed, fmt.Sprintf("@%s (%v)", crewMemberName(crew, targetID), err))
		}
	}
	if len(failed) > 0 {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Could not deliver message #%d to %s. Resume the member session or retry.", msg.Sequence, strings.Join(failed, ", ")), s.now())
	}
}

func (s *Service) postSystemMessage(ctx context.Context, jobID, text string, at time.Time) {
	_, _ = s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      jobID,
		AuthorKind: domain.CrewAuthorSystem,
		Kind:       domain.CrewMessagePost,
		Text:       text,
		CreatedAt:  at,
	}, 0, 0)
}

func formatRoomDelivery(jobID string, sequence int64, senderName, text string) string {
	return fmt.Sprintf("[Crew room · job %s · #%d · from %s]\n%s\n\nReply in the room with `ao crew say`.", jobID, sequence, senderName, text)
}

func crewMemberName(crew []domain.CrewMember, memberID string) string {
	if m, ok := domain.CrewMemberByID(crew, memberID); ok && m.Name != "" {
		return m.Name
	}
	return memberID
}

// appendActiveSeats adds each member seated and not on standby that ids lacks.
func appendActiveSeats(ids []string, job domain.CrewJob, memberIDs ...string) []string {
	for _, memberID := range memberIDs {
		if seat, ok := job.SeatFor(memberID); ok && !seat.Standby && !slices.Contains(ids, memberID) {
			ids = append(ids, memberID)
		}
	}
	return ids
}

// formatLiveCrewStateHeader builds a compact, ground-truth summary of every
// seated member's live state and idle duration so Captain never infers live
// work from stale room history.
func formatLiveCrewStateHeader(job domain.CrewJob, crew []domain.CrewMember, now time.Time) string {
	parts := make([]string, 0, len(job.Seats))
	for _, seat := range job.Seats {
		name := crewMemberName(crew, seat.MemberID)
		state := string(seat.State)
		if seat.Standby && seat.SessionID == "" {
			state = "standby"
		}
		var details []string
		if seat.LastActivityAt != nil && !seat.LastActivityAt.IsZero() && state != "working" && state != "standby" {
			details = append(details, formatCrewElapsed(now.Sub(*seat.LastActivityAt)))
		}
		if job.Pen == seat.MemberID {
			details = append(details, "pen")
		}
		if len(details) > 0 {
			parts = append(parts, fmt.Sprintf("%s=%s (%s)", name, state, strings.Join(details, ", ")))
		} else {
			parts = append(parts, fmt.Sprintf("%s=%s", name, state))
		}
	}
	var extras []string
	if job.PausedAt != nil {
		extras = append(extras, "paused")
	}
	if job.AgentMsgBudget > 0 {
		extras = append(extras, fmt.Sprintf("budget: %d/%d", job.AgentMsgCount, job.AgentMsgBudget))
	}
	if len(job.BudgetBlocked) > 0 {
		extras = append(extras, "budget_blocked: "+strings.Join(job.BudgetBlocked, ","))
	}
	if len(extras) > 0 {
		return fmt.Sprintf("[Live crew state: %s | %s]", strings.Join(parts, ", "), strings.Join(extras, " | "))
	}
	return fmt.Sprintf("[Live crew state: %s]", strings.Join(parts, ", "))
}

func formatCrewElapsed(d time.Duration) string {
	if d < 0 {
		d = 0
	}
	switch {
	case d < time.Minute:
		return fmt.Sprintf("%ds ago", int(d.Seconds()))
	case d < time.Hour:
		return fmt.Sprintf("%dm ago", int(d.Minutes()))
	case d < 48*time.Hour:
		return fmt.Sprintf("%dh ago", int(d.Hours()))
	default:
		return fmt.Sprintf("%dd ago", int(d.Hours()/24))
	}
}

func (s *Service) allowRate(jobID, authorID string, now time.Time) bool {
	key := jobID + "\x00" + authorID
	s.mu.Lock()
	defer s.mu.Unlock()
	// Evict idle buckets (>5 minutes old) so the map never grows without bound.
	if len(s.rateBuckets) > 32 {
		cutoff := now.Add(-5 * time.Minute)
		for k, b := range s.rateBuckets {
			if k != key && b.last.Before(cutoff) {
				delete(s.rateBuckets, k)
			}
		}
	}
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
