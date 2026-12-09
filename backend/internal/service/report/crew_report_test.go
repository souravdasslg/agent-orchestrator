package report

import (
	"context"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

type crewSeatStore struct {
	*fakeStore
	seats map[domain.SessionID]struct{ member, job string }
}

func (s *crewSeatStore) CrewSeatDetails(_ context.Context, id domain.SessionID) (string, string, bool, error) {
	seat, ok := s.seats[id]
	return seat.member, seat.job, ok, nil
}

func TestCreateRefusesCrewJobSessionButAllowsStandaloneMember(t *testing.T) {
	ctx := context.Background()
	base := &fakeStore{
		ok:      true,
		session: domain.SessionRecord{ID: "mer-1", ProjectID: "mer", Kind: domain.KindWorker},
	}
	st := &crewSeatStore{
		fakeStore: base,
		seats: map[domain.SessionID]struct{ member, job string }{
			"mer-1": {member: "builder", job: "job-1"},
		},
	}
	svc := New(Deps{Store: st})

	_, err := svc.Create(ctx, CreateInput{SessionID: "mer-1", State: domain.ReportDone, Note: "done"})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "REPORT_CREW_USE_ROOM" {
		t.Fatalf("crew job report err = %v, want REPORT_CREW_USE_ROOM", err)
	}

	// Standalone Phase 2 crew member (job == "") still reports normally.
	st.seats["mer-1"] = struct{ member, job string }{member: "builder", job: ""}
	if _, err := svc.Create(ctx, CreateInput{SessionID: "mer-1", State: domain.ReportDone, Note: "done"}); err != nil {
		t.Fatalf("standalone crew member report failed: %v", err)
	}
}
