package crew_test

import (
	"context"
	"fmt"
	"strings"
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
	onSpawn func()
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
	if j.onSpawn != nil {
		j.onSpawn()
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

	// Valid desktop secret approves and kicks off the first writer (Designer) while
	// queueing the second shared-checkout writer (Builder) behind Designer's pen and
	// keeping Reviewer standby.
	running, err := svc.ApprovePlan(ctx, crewtest.Project, job.ID, secret)
	if err != nil {
		t.Fatalf("ApprovePlan: %v", err)
	}
	if running.Phase != domain.CrewJobPhaseRunning {
		t.Fatalf("phase = %s, want running", running.Phase)
	}
	if len(spawns.spawned) != 3 {
		t.Fatalf("spawned count = %d, want 3 (captain, pm, designer; builder queued behind pen, reviewer standby)", len(spawns.spawned))
	}
	if running.Pen != "designer" || len(running.PenQueue) != 1 || running.PenQueue[0].MemberID != "builder" {
		t.Fatalf("pen=%q queue=%+v; want designer holding pen with builder queued", running.Pen, running.PenQueue)
	}
	for _, seat := range running.Seats {
		if seat.MemberID == "reviewer" && (seat.SessionID != "" || !seat.Standby) {
			t.Fatalf("reviewer should remain standby: %+v", seat)
		}
	}

	// Unrelated session cannot finish the job.
	if _, err := svc.FinishJob(ctx, crewtest.Project, job.ID, "unrelated-session", "hijack"); !errors.As(err, &apiErr) || apiErr.Code != "CREW_NOT_ON_JOB" {
		t.Fatalf("unrelated FinishJob = %v, want CREW_NOT_ON_JOB", err)
	}

	// Captain closes job; all 3 live sessions are killed and history remains readable.
	done, err := svc.FinishJob(ctx, crewtest.Project, job.ID, captainSession, "All finished.")
	if err != nil {
		t.Fatalf("FinishJob: %v", err)
	}
	if done.Phase != domain.CrewJobPhaseDone || len(spawns.killed) != 3 {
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

func TestCrewJobCreateMentionsAndDedup(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	svc := crewsvc.New(store, spawns)
	ctx := context.Background()

	// Tagged by ID ("qa", "designer", unknown "ghost") plus typed "@Reviewer" and "@nobody",
	// and a figma.com hint that also matches Designer: each member seats once, active, with reason "tagged".
	job, err := svc.CreateJob(
		ctx,
		crewtest.Project,
		"Dark mode https://www.figma.com/design/abc @Reviewer @nobody check contrast",
		"qa", "designer", "ghost", "qa",
	)
	if err != nil {
		t.Fatal(err)
	}

	seatByID := map[string]domain.CrewJobSeat{}
	for _, s := range job.Seats {
		if _, dup := seatByID[s.MemberID]; dup {
			t.Fatalf("duplicate seat for %s: %+v", s.MemberID, job.Seats)
		}
		seatByID[s.MemberID] = s
	}
	for _, want := range []string{"captain", "pm", "qa", "designer", "reviewer"} {
		seat, ok := seatByID[want]
		if !ok {
			t.Fatalf("expected seat for %s, got %+v", want, job.Seats)
		}
		if seat.Standby {
			t.Errorf("seat %s should be active, not standby", want)
		}
	}
	for _, tagged := range []string{"qa", "designer", "reviewer"} {
		if seatByID[tagged].CalledReason != "tagged" {
			t.Errorf("seat %s calledReason = %q, want tagged", tagged, seatByID[tagged].CalledReason)
		}
	}
	if _, ok := seatByID["ghost"]; ok {
		t.Fatalf("unknown id should not be seated")
	}

	// Captain's start prompt names who the user tagged.
	if len(spawns.spawned) < 1 {
		t.Fatal("expected captain spawn")
	}
	captainPrompt := spawns.spawned[0].Prompt
	for _, name := range []string{"QA", "Designer", "Reviewer"} {
		if !strings.Contains(captainPrompt, name) {
			t.Errorf("captain prompt missing tagged member %q: %s", name, captainPrompt)
		}
	}

	// Message #1 stores the resolved mentions.
	msgs, err := svc.ListRoom(ctx, crewtest.Project, job.ID, 0)
	if err != nil || len(msgs) != 1 {
		t.Fatalf("ListRoom = %+v, err=%v", msgs, err)
	}
	wantMentions := map[string]bool{"qa": true, "designer": true, "reviewer": true}
	if len(msgs[0].Mentions) != len(wantMentions) {
		t.Fatalf("message #1 mentions = %v, want qa/designer/reviewer", msgs[0].Mentions)
	}
	for _, id := range msgs[0].Mentions {
		if !wantMentions[id] {
			t.Errorf("unexpected mention %q in message #1", id)
		}
	}
}

func TestCrewJobCreateAtAllMentionSeatsAllMembersAndRecordsMentions(t *testing.T) {
	store, _ := crewtest.NewStore(t)
	spawns := &jobSpawns{store: store}
	svc := crewsvc.New(store, spawns)
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Heads up @all let's coordinate this release")
	if err != nil {
		t.Fatal(err)
	}
	msgs, err := svc.ListRoom(ctx, crewtest.Project, job.ID, 0)
	if err != nil || len(msgs) != 1 {
		t.Fatalf("ListRoom = %+v, err=%v", msgs, err)
	}
	if len(msgs[0].Mentions) < 5 {
		t.Fatalf("expected @all to record all default crew members in message #1, got %v", msgs[0].Mentions)
	}
	if len(job.Seats) < 5 {
		t.Fatalf("expected @all to seat all default crew members, got %d seats", len(job.Seats))
	}
}

func TestCrewUpsertTaskPreservesOmittedFieldsAndRefusesUnknownID(t *testing.T) {
	const secret = "sec"
	svc, _, _, _, _ := newJobHarness(t, secret)
	ctx := context.Background()

	job, err := svc.CreateJob(ctx, crewtest.Project, "Build export")
	if err != nil {
		t.Fatal(err)
	}
	capSeat, _ := job.SeatFor("captain")
	planned, err := svc.SubmitPlan(ctx, crewtest.Project, job.ID, crewsvc.PlanInput{
		Summary:       "Export",
		Steps:         []string{"Write CSV"},
		Seats:         []string{"builder"},
		Tasks:         []crewsvc.PlanTaskInput{{Title: "Write CSV", AssigneeID: "builder"}},
		CallerSession: capSeat.SessionID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(planned.Tasks) != 1 {
		t.Fatalf("planned tasks = %+v", planned.Tasks)
	}
	taskID := planned.Tasks[0].ID

	// State-only update keeps existing title and assignee.
	updated, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crewsvc.TaskInput{
		ID:            taskID,
		State:         domain.CrewTaskInProgress,
		CallerSession: capSeat.SessionID,
	})
	if err != nil {
		t.Fatalf("state-only UpsertTask: %v", err)
	}
	if updated.Title != "Write CSV" || updated.AssigneeID != "builder" || updated.State != domain.CrewTaskInProgress {
		t.Fatalf("state-only updated = %+v", updated)
	}

	// Assignee-only update keeps existing title and in_progress state (never resets to pending).
	reassigned, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crewsvc.TaskInput{
		ID:            taskID,
		AssigneeID:    new("qa"),
		CallerSession: capSeat.SessionID,
	})
	if err != nil {
		t.Fatalf("assignee-only UpsertTask: %v", err)
	}
	if reassigned.Title != "Write CSV" || reassigned.AssigneeID != "qa" || reassigned.State != domain.CrewTaskInProgress {
		t.Fatalf("assignee-only updated = %+v", reassigned)
	}

	// Unknown ID is refused instead of creating a duplicate task.
	_, err = svc.UpsertTask(ctx, crewtest.Project, job.ID, crewsvc.TaskInput{
		ID:            "task-does-not-exist",
		Title:         "Write CSV",
		State:         domain.CrewTaskDone,
		CallerSession: capSeat.SessionID,
	})
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) || apiErr.Code != "CREW_TASK_NOT_FOUND" {
		t.Fatalf("unknown ID err = %v, want CREW_TASK_NOT_FOUND", err)
	}

	// Empty ID creates a new task (defaulting state to pending).
	created, err := svc.UpsertTask(ctx, crewtest.Project, job.ID, crewsvc.TaskInput{
		Title:         "Follow-up docs",
		CallerSession: capSeat.SessionID,
	})
	if err != nil {
		t.Fatalf("create UpsertTask: %v", err)
	}
	if created.ID == "" || created.ID == taskID || created.State != domain.CrewTaskPending {
		t.Fatalf("created = %+v", created)
	}
}

func TestCrewMemberEffortPersistsAndPropagatesToSpawn(t *testing.T) {
	svc, _, spawns, _, _ := newJobHarness(t, "sec")
	ctx := context.Background()

	crew, err := svc.List(ctx, crewtest.Project)
	if err != nil {
		t.Fatal(err)
	}
	for i := range crew {
		if crew[i].ID == domain.CrewCaptainID {
			crew[i].Harness = domain.HarnessClaudeCode
			crew[i].Model = "claude-opus-5-6"
			crew[i].Effort = "xhigh"
		}
	}
	saved, err := svc.Replace(ctx, crewtest.Project, crew)
	if err != nil {
		t.Fatalf("Replace crew with effort: %v", err)
	}
	capMember, _ := domain.CrewMemberByID(saved, domain.CrewCaptainID)
	if capMember.Effort != "xhigh" || capMember.Model != "claude-opus-5-6" {
		t.Fatalf("saved captain = %+v", capMember)
	}

	if _, err := svc.CreateJob(ctx, crewtest.Project, "Check effort propagation"); err != nil {
		t.Fatalf("CreateJob: %v", err)
	}
	if len(spawns.spawned) == 0 {
		t.Fatal("expected captain spawn")
	}
	capSpawn := spawns.spawned[0]
	if capSpawn.AgentConfig.Model != "claude-opus-5-6" || capSpawn.AgentConfig.Effort != "xhigh" || !capSpawn.EffortOverride {
		t.Fatalf("captain spawn config = %+v, want model=claude-opus-5-6 effort=xhigh EffortOverride=true", capSpawn)
	}
}
