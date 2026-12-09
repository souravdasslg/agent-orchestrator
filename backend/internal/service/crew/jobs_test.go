package crew_test

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

type jobSpawns struct {
	mu      sync.Mutex
	store   *sqlite.Store
	next    int
	spawned []ports.SpawnConfig
	killed  []domain.SessionID
}

func (j *jobSpawns) Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	j.mu.Lock()
	j.next++
	id := domain.SessionID(fmt.Sprintf("%s-%d", cfg.ProjectID, j.next))
	j.spawned = append(j.spawned, cfg)
	j.mu.Unlock()

	rec := domain.SessionRecord{
		ID:        id,
		ProjectID: cfg.ProjectID,
		Kind:      cfg.Kind,
		Harness:   domain.HarnessClaudeCode,
		Mode:      domain.SessionModeChat,
		Activity:  domain.Activity{State: domain.ActivityIdle, LastActivityAt: time.Now().UTC()},
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
	}
	if _, err := j.store.CreateSession(ctx, rec); err != nil {
		return domain.Session{}, 0, 0, err
	}
	if cfg.CrewMemberID != "" {
		if err := j.store.RecordCrewJobSeat(ctx, id, cfg.CrewMemberID, cfg.CrewJobID); err != nil {
			return domain.Session{}, 0, 0, err
		}
	}
	return domain.Session{SessionRecord: rec}, 0, 0, nil
}

func (j *jobSpawns) Kill(ctx context.Context, id domain.SessionID) (bool, error) {
	j.mu.Lock()
	j.killed = append(j.killed, id)
	j.mu.Unlock()
	rec, ok, err := j.store.GetSession(ctx, id)
	if err == nil && ok {
		rec.IsTerminated = true
		_ = j.store.UpdateSession(ctx, rec)
	}
	return true, nil
}

type fakeRelay struct {
	mu         sync.Mutex
	deliveries []relayCall
}

type relayCall struct {
	sessionID domain.SessionID
	text      string
	options   ports.MessageDeliveryOptions
}

func (r *fakeRelay) RelaySessionChatTurn(_ context.Context, id domain.SessionID, text, _ string, options ports.MessageDeliveryOptions) (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.deliveries = append(r.deliveries, relayCall{sessionID: id, text: text, options: options})
	return "turn-1", nil
}

func (r *fakeRelay) countFor(id domain.SessionID) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, d := range r.deliveries {
		if d.sessionID == id {
			n++
		}
	}
	return n
}

func newJobHarness(t *testing.T, secret string) (*crewsvc.Service, *sqlite.Store, *jobSpawns, *fakeRelay, *time.Time) {
	t.Helper()
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	relay := &fakeRelay{}
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	svc := crewsvc.New(store, spawns,
		crewsvc.WithRelay(relay),
		crewsvc.WithApprovalSecret(secret),
		crewsvc.WithClock(func() time.Time { return now }),
	)
	return svc, store, spawns, relay, &now
}

func TestCrewJobLifecycleApprovalAndCleanup(t *testing.T) {
	const secret = "desktop-per-launch-secret"
	svc, _, spawns, _, _ := newJobHarness(t, secret)
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Dark mode for editor https://www.figma.com/design/abc")
	if err != nil {
		t.Fatalf("CreateJob: %v", err)
	}
	if job.Phase != domain.CrewJobPhasePlanning || len(job.Seats) != 3 || job.Seats[2].MemberID != "designer" {
		t.Fatalf("created job = %+v", job)
	}
	if len(spawns.spawned) != 2 || spawns.spawned[0].CrewMemberID != "captain" || spawns.spawned[1].CrewMemberID != "pm" {
		t.Fatalf("expected captain and pm spawned: %+v", spawns.spawned)
	}
	captainSession := job.Seats[0].SessionID

	// Non-Captain cannot submit a plan.
	_, err = svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary: "Nope", Steps: []string{"Step 1"}, CallerSession: job.Seats[1].SessionID,
	})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_CAPTAIN_ONLY" {
		t.Fatalf("non-captain plan err = %v, want CREW_CAPTAIN_ONLY", err)
	}

	// Captain submits plan with active Designer/Builder and standby Reviewer.
	planned, err := svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary:       "Here is the plan:",
		Steps:         []string{"Palette", "Switch"},
		PMBrief:       "Scope: dark theme only.",
		Seats:         []string{"designer", "builder"},
		Standby:       []string{"reviewer"},
		CallerSession: captainSession,
	})
	if err != nil {
		t.Fatalf("SubmitPlan: %v", err)
	}
	if planned.Phase != domain.CrewJobPhaseAwaitingApproval || len(planned.Tasks) != 2 {
		t.Fatalf("planned = %+v", planned)
	}

	// Approval fails without secret or with wrong secret.
	for _, bad := range []string{"", "wrong-secret"} {
		_, err = svc.ApprovePlan(ctx, crewtest.Project, job.ID, bad)
		if !errors.As(err, &apiErr) || apiErr.Code != "CREW_APPROVAL_USER_ONLY" {
			t.Fatalf("ApprovePlan(%q) = %v, want CREW_APPROVAL_USER_ONLY", bad, err)
		}
	}

	// Valid desktop secret approves and kicks off Designer + Builder, keeping Reviewer standby.
	running, err := svc.ApprovePlan(ctx, crewtest.Project, job.ID, secret)
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}
	if running.Phase != domain.CrewJobPhaseRunning {
		t.Fatalf("phase = %s, want running", running.Phase)
	}
	if len(spawns.spawned) != 4 {
		t.Fatalf("spawned count = %d, want 4 (captain, pm, designer, builder; reviewer standby)", len(spawns.spawned))
	}
	for _, seat := range running.Seats {
		if seat.MemberID == "reviewer" && (seat.SessionID != "" || !seat.Standby) {
			t.Fatalf("reviewer should remain standby: %+v", seat)
		}
	}

	// Captain closes job; all 4 live sessions are killed and history remains readable.
	done, err := svc.FinishJob(ctx, crewtest.Project, job.ID, captainSession, "All finished.")
	if err != nil {
		t.Fatalf("FinishJob: %v", err)
	}
	if done.Phase != domain.CrewJobPhaseDone || len(spawns.killed) != 4 {
		t.Fatalf("done phase=%s killed=%d", done.Phase, len(spawns.killed))
	}
	msgs, err := svc.ListRoom(ctx, crewtest.Project, job.ID, 0)
	if err != nil || len(msgs) < 3 {
		t.Fatalf("room history after done = %d, err=%v", len(msgs), err)
	}
}

func TestCreateJobSkipsPMWhenRemovedFromSavedCrew(t *testing.T) {
	svc, _, spawns, _, _ := newJobHarness(t, "sec")
	ctx := context.Background()

	noPM := make([]domain.CrewMember, 0, 5)
	for _, m := range domain.DefaultCrew() {
		if m.ID != "pm" {
			noPM = append(noPM, m)
		}
	}
	if _, err := svc.Replace(ctx, crewtest.Project, noPM); err != nil {
		t.Fatal(err)
	}
	job, err := svc.CreateJob(ctx, crewtest.Project, "Small tweak")
	if err != nil {
		t.Fatal(err)
	}
	if len(job.Seats) != 1 || job.Seats[0].MemberID != "captain" || len(spawns.spawned) != 1 {
		t.Fatalf("seats=%+v spawned=%d, want captain only", job.Seats, len(spawns.spawned))
	}
}
