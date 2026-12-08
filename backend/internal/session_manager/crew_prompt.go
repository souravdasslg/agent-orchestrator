// Fork addition (Crew). A crew member's session knows who it is, its own
// instructions and the rest of its project's crew. The seat is recorded at
// spawn and read back on every prompt build, the spawn's own included.
package sessionmanager

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

// crewStore is the part of the store crew sessions need; stores without it
// simply start no crew sessions.
type crewStore interface {
	CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	RecordCrewSeat(ctx context.Context, sessionID domain.SessionID, memberID string) error
	CrewSeat(ctx context.Context, sessionID domain.SessionID) (memberID string, found bool, err error)
}

// recordCrewSeat records which crew member a spawn is for, so every prompt
// build finds it. A fork of a crew member is the same member. A session moved
// in from another machine arrives without a seat: its crew is in that
// machine's database. A crew start whose seat can't be written fails, so a
// member never forgets who it is at its first restore.
func (m *Manager) recordCrewSeat(ctx context.Context, cfg ports.SpawnConfig, sessionID domain.SessionID) error {
	store, ok := m.store.(crewStore)
	if !ok || sessionID == "" {
		return nil
	}
	memberID := cfg.CrewMemberID
	if memberID == "" && cfg.Fork != nil && cfg.Fork.SourceSessionID != "" {
		source, found, err := store.CrewSeat(ctx, cfg.Fork.SourceSessionID)
		if err != nil {
			// An ordinary fork never depends on the crew's table.
			m.logger.Warn("crew: read the fork source's seat", "source", cfg.Fork.SourceSessionID, "error", err)
			return nil
		}
		if found {
			memberID = source
		}
	}
	if memberID == "" {
		return nil
	}
	return store.RecordCrewSeat(ctx, sessionID, memberID)
}

// crewPrompt is the crew section of a crew member's prompt, or "" for every
// other session and for a member no longer on its crew.
func (m *Manager) crewPrompt(ctx context.Context, projectID domain.ProjectID, sessionID domain.SessionID) string {
	store, ok := m.store.(crewStore)
	// Only a project's sessions can be on its crew.
	if !ok || projectID == "" || sessionID == "" {
		return ""
	}
	memberID, found, err := store.CrewSeat(ctx, sessionID)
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
	if self.Instructions != "" {
		fmt.Fprintf(&b, "\n\nYour own instructions:\n\n%s", self.Instructions)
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
