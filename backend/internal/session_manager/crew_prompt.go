// Fork addition (Crew). A crew member's session knows who it is, its own
// instructions and the rest of its project's crew. The seat is recorded once
// at spawn; every later prompt build (each restore) reads it back.
package sessionmanager

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// crewMemberKey hands a spawn's crew member from recordCrewSeat to the prompt
// built in the same spawn, which then needn't read the seat back.
type crewMemberKey struct{}

// crewStore is the part of the store crew sessions need; stores without it
// simply start no crew sessions.
type crewStore interface {
	CrewRoster(ctx context.Context, projectID domain.ProjectID, memberID string) ([]domain.CrewMember, error)
	RecordCrewSeat(ctx context.Context, sessionID domain.SessionID, memberID string) error
	CrewSeat(ctx context.Context, sessionID domain.SessionID) (memberID string, found bool, err error)
}

// recordCrewSeat records which crew member a spawn is for, so every later
// prompt build (restores included) finds it.
func (m *Manager) recordCrewSeat(ctx context.Context, cfg ports.SpawnConfig, sessionID domain.SessionID) context.Context {
	if cfg.CrewMemberID == "" || sessionID == "" {
		return ctx
	}
	if store, ok := m.store.(crewStore); ok {
		if err := store.RecordCrewSeat(ctx, sessionID, cfg.CrewMemberID); err != nil {
			m.logger.Warn("crew: record seat", "session", sessionID, "member", cfg.CrewMemberID, "error", err)
		}
	}
	return context.WithValue(ctx, crewMemberKey{}, cfg.CrewMemberID)
}

// crewPrompt is the crew section of a crew member's prompt, or "" for every
// other session and for a member no longer on its crew.
func (m *Manager) crewPrompt(ctx context.Context, projectID domain.ProjectID, sessionID domain.SessionID) string {
	store, ok := m.store.(crewStore)
	if !ok || sessionID == "" {
		return ""
	}
	memberID, found := ctx.Value(crewMemberKey{}).(string)
	if !found {
		var err error
		if memberID, found, err = store.CrewSeat(ctx, sessionID); err != nil {
			m.logger.Warn("crew: read seat", "session", sessionID, "error", err)
			return ""
		}
	}
	if !found {
		return ""
	}
	saved, err := store.CrewRoster(ctx, projectID, memberID)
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
		tag := string(member.Access)
		if member.Role == domain.CrewRoleCaptain {
			tag = "Captain, " + tag
		}
		fmt.Fprintf(&b, " [%s]", tag)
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
