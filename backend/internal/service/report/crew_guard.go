// Fork addition (Crew). Crew job sessions communicate in the crew room with
// `ao crew say` / `ao crew done` rather than filing orchestrator reports.
package report

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

type crewSeatDetailsReader interface {
	CrewSeatDetails(ctx context.Context, sessionID domain.SessionID) (memberID, jobID string, found bool, err error)
}

func checkCrewJobReportRefusal(ctx context.Context, st Store, sessionID domain.SessionID) error {
	reader, ok := st.(crewSeatDetailsReader)
	if !ok {
		return nil
	}
	_, jobID, found, err := reader.CrewSeatDetails(ctx, sessionID)
	if err != nil {
		return nil //nolint:nilerr // fail open if crew seat metadata cannot be read
	}
	if !found || jobID == "" {
		return nil
	}
	return apierr.Invalid("REPORT_CREW_USE_ROOM", "Crew job sessions post to the crew room with `ao crew say` or `ao crew done`, not `ao report`", nil)
}
