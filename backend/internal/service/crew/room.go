// Fork addition (Crew). Shared job room: monotonic messages, @mention / @all
// relay via service/chat, standby wake, rate limiting, 60s repeat suppression,
// and per-job agent message budget.
package crew

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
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

const maxClientMessageID = 128

// PostInput is one message posted to a job's room.
type PostInput struct {
	Text          string
	Mentions      []string
	MentionAll    bool
	Kind          domain.CrewMessageKind
	CallerSession domain.SessionID
	// ClientMessageID makes a resend return the first post.
	ClientMessageID string
}

// PostResult is the stored (or deduplicated) room message.
type PostResult struct {
	Message    domain.CrewRoomMessage
	Suppressed bool
}

// ListRoom returns a job's room messages strictly after afterSequence, oldest first.
func (s *Service) ListRoom(ctx context.Context, projectID domain.ProjectID, jobID string, afterSequence int64) ([]domain.CrewRoomMessage, error) {
	if _, err := s.loadJob(ctx, projectID, jobID); err != nil {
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
	unlock := s.lockPosts(jobID)
	defer unlock()
	job, err := s.loadJob(ctx, projectID, jobID)
	if err != nil {
		return PostResult{}, err
	}
	text := strings.TrimSpace(input.Text)
	if text == "" {
		return PostResult{}, apierr.Invalid("CREW_MESSAGE_EMPTY", "Message text is required", nil)
	}
	if utf8.RuneCountInString(text) > domain.MaxCrewRoomMessageLength {
		return PostResult{}, apierr.Invalid("CREW_MESSAGE_TOO_LONG", fmt.Sprintf("Message must be %d characters or fewer", domain.MaxCrewRoomMessageLength), nil)
	}
	if len(input.ClientMessageID) > maxClientMessageID {
		return PostResult{}, apierr.Invalid("CREW_CLIENT_MESSAGE_ID_TOO_LONG", fmt.Sprintf("clientMessageId must be %d characters or fewer", maxClientMessageID), nil)
	}

	authorKind := domain.CrewAuthorUser
	authorID := ""
	senderName := "User"
	if input.CallerSession != "" {
		memberID, err := s.requireSeatOnJob(ctx, input.CallerSession, job)
		if err != nil {
			return PostResult{}, err
		}
		authorKind = domain.CrewAuthorMember
		authorID = memberID
		senderName = crewMemberName(crew, memberID)
	}

	now := s.now()
	isAgent := authorKind == domain.CrewAuthorMember
	messageID := s.newID("msg")
	// Explicit mention IDs (composer chips / --mention flags) come before parsed @mentions.
	mentions := make([]string, 0, len(input.Mentions))
	for _, ref := range input.Mentions {
		if m, ok := domain.FindCrewMember(crew, ref); ok && !slices.Contains(mentions, m.ID) {
			mentions = append(mentions, m.ID)
		}
	}
	if input.ClientMessageID != "" {
		messageID = clientPostID(job.ID, authorID, input.ClientMessageID)
		if prev, found, err := s.earlierPost(ctx, messageID, text, mentions); err != nil || found {
			return PostResult{Message: prev, Suppressed: found}, err
		}
	}
	// Closed jobs reject new posts (settled decision).
	if !domain.IsOpenCrewJob(job.Phase) {
		return PostResult{}, apierr.Conflict("CREW_JOB_CLOSED", "Job is closed; start a follow-up job", nil)
	}

	// Identical repeat suppression within 60 seconds: return 200 with original message,
	// no re-wake, and no budget increment (settled decision).
	if isAgent {
		if job.PausedAt != nil {
			asked, err := s.userAskedSince(ctx, job.ID, authorID, input.CallerSession, *job.PausedAt)
			if err != nil {
				return PostResult{}, err
			}
			if !asked {
				return PostResult{}, refuseWhilePaused(job, input.CallerSession)
			}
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

	parsedMentions, parsedAll := domain.ExtractCrewMentions(text, crew)
	mentionAll := input.MentionAll || parsedAll
	explicit := slices.Clone(mentions)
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

	// A user post while paused asks only the members it reaches; ResumeJob ends the pause.
	if !isAgent {
		if job.PausedAt == nil {
			s.clearBudgetBlocked(job.ID)
		}
		if len(mentions) == 0 && !mentionAll {
			if _, hasCaptain := job.SeatFor(domain.CrewCaptainID); hasCaptain {
				mentions = append(mentions, domain.CrewCaptainID)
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

	// A resend returns the stored post without delivering it again, so from here on the delivery outlives the request.
	ctx = context.WithoutCancel(ctx)
	saved, err := s.store.AppendCrewMessage(ctx, domain.CrewRoomMessage{
		ID:         messageID,
		JobID:      job.ID,
		AuthorKind: authorKind,
		AuthorID:   authorID,
		Kind:       kind,
		Text:       text,
		Mentions:   mentions,
		CreatedAt:  now,
	}, agentDelta, budgetDelta)
	if err != nil {
		if input.ClientMessageID != "" {
			if prev, found, prevErr := s.earlierPost(ctx, messageID, text, explicit); prevErr != nil || found {
				return PostResult{Message: prev, Suppressed: found}, prevErr
			}
		}
		return PostResult{}, err
	}
	unlock()

	// Soft system warning once at 80% of agent message budget.
	if isAgent && job.AgentMsgBudget > 0 {
		warnThreshold := (job.AgentMsgBudget * domain.CrewBudgetWarnPercent) / 100
		if warnThreshold > 0 && job.AgentMsgCount < warnThreshold && job.AgentMsgCount+1 >= warnThreshold {
			s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Heads up: this job has used %d of %d agent room messages.", job.AgentMsgCount+1, job.AgentMsgBudget), now)
		}
	}

	job.AgentMsgCount += agentDelta
	job.AgentMsgBudget += budgetDelta
	if !isAgent {
		s.clearStalled(job.ID)
	}
	// Deliver only to mentioned members (never sender, never unmentioned idle members).
	s.deliverRoomMessage(ctx, job, crew, saved, senderName, input.CallerSession, !isAgent)
	s.settlePen(ctx, job.ID, crew, mentions...)
	return PostResult{Message: saved}, nil
}

// clientPostID derives a room message's ID from its sender's own, so the same post cannot be stored twice.
func clientPostID(jobID, authorID, clientMessageID string) string {
	sum := sha256.Sum256([]byte(jobID + "\x00" + authorID + "\x00" + clientMessageID))
	return "msg-" + hex.EncodeToString(sum[:16])
}

func (s *Service) earlierPost(ctx context.Context, messageID, text string, mentions []string) (domain.CrewRoomMessage, bool, error) {
	prev, found, err := s.store.GetCrewMessage(ctx, messageID)
	if err != nil || !found {
		return domain.CrewRoomMessage{}, false, err
	}
	unnamed := func(memberID string) bool { return !slices.Contains(prev.Mentions, memberID) }
	if prev.Text != text || slices.ContainsFunc(mentions, unnamed) {
		return domain.CrewRoomMessage{}, false, apierr.Conflict("CHAT_MESSAGE_IDEMPOTENCY_CONFLICT", "clientMessageId belongs to a different message", nil)
	}
	return prev, true, nil
}

func (s *Service) deliverRoomMessage(
	ctx context.Context,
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
		if err := s.deliverRoomTurnWithPen(ctx, &job, crew, seat, baseDeliveryText, domain.CrewRelayClientMessageID(msg.ID, targetID), msg.Sequence, ports.MessageDeliveryOptions{
			SenderSessionID: string(senderSession),
			SenderName:      senderName,
			AuthoredByUser:  authoredByUser,
		}); errors.Is(err, errTurnRecorded) {
			s.postDeliveryFailure(ctx, job.ID, crewMemberName(crew, targetID), err, "")
		} else if err != nil {
			failed = append(failed, fmt.Sprintf("@%s (%v)", crewMemberName(crew, targetID), err))
		}
	}
	if len(failed) > 0 {
		s.postSystemMessage(ctx, job.ID, fmt.Sprintf("Could not deliver message #%d to %s. Resume the member session or retry.", msg.Sequence, strings.Join(failed, ", ")), s.now())
	}
}

// postDeliveryFailure posts failure, unless the member's chat already has the message and must not get it twice.
func (s *Service) postDeliveryFailure(ctx context.Context, jobID, name string, err error, failure string) {
	if errors.Is(err, errTurnRecorded) {
		cause := strings.TrimPrefix(err.Error(), errTurnRecorded.Error()+": ")
		failure = fmt.Sprintf("@%s has the message, but its agent may not have started: %s. Check its chat and retry the message there.", name, cause)
	}
	s.postSystemMessage(ctx, jobID, failure, s.now())
}

func (s *Service) postSystemMessage(ctx context.Context, jobID, text string, at time.Time) {
	_, err := s.store.AppendCrewMessage(context.WithoutCancel(ctx), domain.CrewRoomMessage{
		ID:         s.newID("msg"),
		JobID:      jobID,
		AuthorKind: domain.CrewAuthorSystem,
		Kind:       domain.CrewMessagePost,
		Text:       text,
		CreatedAt:  at,
	}, 0, 0)
	s.logFailure("post in room", jobID, err)
}

func formatRoomDelivery(jobID string, sequence int64, senderName, text string) string {
	return fmt.Sprintf("[Crew room · job %s · #%d · from %s]\n%s\n\nReply in the room with `ao crew say`.", jobID, sequence, senderName, text)
}

func formatHandoff(job domain.CrewJob, sequence int64, senderName, note string) string {
	return fmt.Sprintf("[Crew handoff · job %s · #%d · from %s]\nYou now hold the pen on branch %s.\n%s\n\nCommit your work on %s and pass the pen with `ao crew handoff <next>` when done.",
		job.ID, sequence, senderName, job.Branch, note, job.Branch)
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
