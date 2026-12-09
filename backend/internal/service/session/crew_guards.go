// Fork addition (Crew). Refuses cloud session moves on shared checkouts and
// refuses PR claiming by non-Captain crew job members (only the Captain opens
// and claims the job's single PR).
package session

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

type crewGuardStore interface {
	CrewSeatDetails(ctx context.Context, sessionID domain.SessionID) (memberID, jobID string, found bool, err error)
	CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
}

func (s *Service) refuseSharedMove(ctx context.Context, rec domain.SessionRecord) error {
	if cs, ok := s.store.(crewGuardStore); ok {
		if _, jobID, found, err := cs.CrewSeatDetails(ctx, rec.ID); err == nil && found && jobID != "" {
			return apierr.Conflict("MOVE_SHARED_WORKTREE", "Crew job sessions share a worktree and cannot move to the cloud.", nil)
		}
	}
	ws := strings.TrimSpace(rec.Metadata.WorkspacePath)
	if ws == "" || rec.ProjectID == "" {
		return nil
	}
	peers, err := s.store.ListSessions(ctx, rec.ProjectID)
	if err != nil {
		return nil //nolint:nilerr // fail open if peer lookup errors
	}
	want := filepath.Clean(ws)
	for _, peer := range peers {
		if peer.ID == rec.ID || peer.IsTerminated || peer.Metadata.WorkspacePath == "" {
			continue
		}
		if filepath.Clean(peer.Metadata.WorkspacePath) == want {
			return apierr.Conflict("MOVE_SHARED_WORKTREE", "This session shares a worktree with another live session and cannot move to the cloud.", nil)
		}
	}
	return nil
}

func (s *Service) refuseNonCaptainClaimPR(ctx context.Context, rec domain.SessionRecord) error {
	cs, ok := s.store.(crewGuardStore)
	if !ok {
		return nil
	}
	memberID, jobID, found, err := cs.CrewSeatDetails(ctx, rec.ID)
	if err != nil || !found || jobID == "" {
		return nil //nolint:nilerr // not a crew job session
	}
	members, err := cs.CrewMembers(ctx, rec.ProjectID)
	if err != nil {
		return nil //nolint:nilerr // fallback if roster unavailable
	}
	if len(members) == 0 {
		members = domain.DefaultCrew()
	}
	for _, m := range members {
		if m.ID == memberID && m.Role == domain.CrewRoleCaptain {
			return nil
		}
	}
	return apierr.Forbidden("CLAIM_PR_CREW_CAPTAIN_ONLY", "Only the crew Captain can open or claim a pull request for a crew job.")
}
