package crew_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func TestCrewRecordsUserSourceEnforcementAndExport(t *testing.T) {
	svc, store, _, _, _ := newJobHarness(t, "sec")
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Dark mode")
	if err != nil {
		t.Fatal(err)
	}
	captainSess := job.Seats[0].SessionID
	pmSess := job.Seats[1].SessionID

	msgs, err := svc.ListRoom(ctx, crewtest.Project, job.ID, 0)
	if err != nil || len(msgs) != 1 {
		t.Fatalf("opening user msg = %+v, err=%v", msgs, err)
	}
	userMsgID := msgs[0].ID

	agentPost, err := svc.PostMessage(ctx, crewtest.Project, job.ID, crewsvc.PostInput{
		Text: "Let's use dark grey", CallerSession: captainSess,
	})
	if err != nil {
		t.Fatal(err)
	}

	// Non-PM session cannot write PM records.
	_, err = svc.CreateRecord(ctx, crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordDecision, Title: "Not PM", CallerSession: captainSess,
	})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_PM_ONLY" {
		t.Fatalf("non-pm write err = %v, want CREW_PM_ONLY", err)
	}

	// User-decided decision citing an agent message is refused.
	_, err = svc.CreateRecord(ctx, crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordDecision, Title: "Bad source", DecidedBy: domain.CrewDecidedByUser,
		SourceMessageID: agentPost.Message.ID, CallerSession: pmSess,
	})
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_DECISION_NEEDS_USER_SOURCE" {
		t.Fatalf("agent source err = %v, want CREW_DECISION_NEEDS_USER_SOURCE", err)
	}

	// User-decided decision citing the user's message succeeds as D-1.
	d1, err := svc.CreateRecord(ctx, crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordDecision, Title: "Dark mode ships in View menu",
		Rationale: "Requested directly by user", DecidedBy: domain.CrewDecidedByUser,
		SourceMessageID: userMsgID, JobID: job.ID, CallerSession: pmSess,
	})
	if err != nil || d1.Number != 1 || d1.Status != "decided" {
		t.Fatalf("d1 = %+v, err=%v", d1, err)
	}

	// Feature F-1 and Change C-1.
	if _, err := svc.CreateRecord(ctx, crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordFeature, Title: "Dark mode", Status: "building",
		DoneWhen: []string{"Contrast AA"}, CallerSession: pmSess,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateRecord(ctx, crewtest.Project, crewsvc.CreateRecordInput{
		Kind: domain.CrewRecordChange, Title: "Added Dark theme setting", Status: "added",
		CallerSession: pmSess,
	}); err != nil {
		t.Fatal(err)
	}

	// Export writes deterministic markdown only when explicitly called.
	project, _, _ := store.GetProject(ctx, string(crewtest.Project))
	files, err := svc.ExportRecords(ctx, crewtest.Project)
	if err != nil || len(files) != 3 {
		t.Fatalf("ExportRecords = %v, err=%v", files, err)
	}
	raw, err := os.ReadFile(filepath.Join(project.Path, "docs", "crew", "decisions.md"))
	if err != nil || !strings.Contains(string(raw), "D-1: Dark mode ships in View menu") {
		t.Fatalf("decisions.md = %q, err=%v", string(raw), err)
	}
}
