// Fork addition (Crew). A crew member's session knows who it is, its own
// instructions and the rest of its project's crew. The seat is recorded once
// at spawn; every prompt build, at spawn and on each restore, reads it back.
package sessionmanager

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

type crewSeatKey struct{}

type crewSeatRequest struct {
	projectID domain.ProjectID
	memberID  string
}

// WithCrewMember marks a spawn as the session of one member of a project's
// crew. The spawn records the seat before it builds the session's prompt.
func WithCrewMember(ctx context.Context, projectID domain.ProjectID, memberID string) context.Context {
	return context.WithValue(ctx, crewSeatKey{}, crewSeatRequest{projectID: projectID, memberID: memberID})
}

// CrewMemberFromContext reads the seat WithCrewMember put on a spawn.
func CrewMemberFromContext(ctx context.Context) (projectID domain.ProjectID, memberID string, ok bool) {
	seat, ok := ctx.Value(crewSeatKey{}).(crewSeatRequest)
	return seat.projectID, seat.memberID, ok
}

// crewStore is the part of the store crew sessions need; stores without it
// simply start no crew sessions.
type crewStore interface {
	CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	RecordCrewSeat(ctx context.Context, sessionID domain.SessionID, projectID domain.ProjectID, memberID string) error
	CrewSeat(ctx context.Context, sessionID domain.SessionID) (domain.ProjectID, string, bool, error)
}

// recordCrewSeat records the seat a spawn was started for. A spawn in another
// project than its seat names records nothing.
func (m *Manager) recordCrewSeat(ctx context.Context, projectID domain.ProjectID, sessionID domain.SessionID) {
	seatProject, memberID, ok := CrewMemberFromContext(ctx)
	if !ok || sessionID == "" || seatProject != projectID {
		return
	}
	store, ok := m.store.(crewStore)
	if !ok {
		return
	}
	if err := store.RecordCrewSeat(ctx, sessionID, projectID, memberID); err != nil {
		m.logger.Warn("crew: record seat", "session", sessionID, "member", memberID, "error", err)
	}
}

// crewPrompt is the crew section of a crew member's prompt, or "" for every
// other session and for a member no longer on its crew.
func (m *Manager) crewPrompt(ctx context.Context, sessionID domain.SessionID) string {
	store, ok := m.store.(crewStore)
	if !ok || sessionID == "" {
		return ""
	}
	projectID, memberID, found, err := store.CrewSeat(ctx, sessionID)
	if err != nil {
		m.logger.Warn("crew: read seat", "session", sessionID, "error", err)
		return ""
	}
	if !found {
		return ""
	}
	saved, err := store.CrewMembers(ctx, projectID)
	if err != nil {
		m.logger.Warn("crew: read crew", "project", projectID, "error", err)
		return ""
	}
	return crewPromptText(domain.CrewOrDefaults(saved), memberID)
}

func crewPromptText(crew []domain.CrewMember, memberID string) string {
	self, ok := domain.CrewMemberByID(crew, memberID)
	if !ok {
		return ""
	}
	var b strings.Builder
	b.WriteString("## Your Crew\n\n")
	fmt.Fprintf(&b, "You are %s, a member of this project's crew: named agents who each have their own session and know each other.", self.Name)
	if self.Role == domain.CrewRoleCaptain {
		b.WriteString(" You are the Captain: you lead the crew's jobs.")
	}
	if self.Description != "" {
		fmt.Fprintf(&b, " What you do: %s.", strings.TrimSuffix(self.Description, "."))
	}
	if self.Access == domain.CrewAccessReads {
		b.WriteString(" You read and talk; leave changing files to the members who write.")
	} else {
		b.WriteString(" You may change files and run tests.")
	}
	if instructions := strings.TrimSpace(self.Instructions); instructions != "" {
		fmt.Fprintf(&b, "\n\nYour own instructions:\n\n%s", instructions)
	}
	b.WriteString("\n\nThe crew, in order:\n")
	for _, member := range crew {
		fmt.Fprintf(&b, "\n- %s", member.Name)
		if member.ID == self.ID {
			b.WriteString(" (you)")
		}
		notes := []string{string(member.Access)}
		if member.Role == domain.CrewRoleCaptain {
			notes = append([]string{"Captain"}, notes...)
		}
		fmt.Fprintf(&b, " [%s]", strings.Join(notes, ", "))
		if member.Description != "" {
			fmt.Fprintf(&b, ": %s", strings.TrimSuffix(member.Description, "."))
		}
		if len(member.CallWhen) > 0 {
			fmt.Fprintf(&b, ". Call on them for: %s", strings.Join(member.CallWhen, ", "))
		}
	}
	b.WriteString("\n\nThe crew's shared room, where members post, ask each other and hand work on, isn't running yet. Until it is, work as an ordinary session: the user talks to you here. When a part of the work belongs to another member, say which member and why, so the user can hand it to them.")
	return b.String()
}
