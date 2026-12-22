package crew_test

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
)

func (h *pauseHarness) lastPost(t *testing.T) string {
	t.Helper()
	room, err := h.svc.ListRoom(context.Background(), crewtest.Project, h.job.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	return room[len(room)-1].Text
}

func TestMemberThatCannotBeStoppedWhileStartingKeepsThePen(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	h.spawns.onSpawn = func() {
		now := h.now
		if err := h.store.UpdateCrewJobPausedAt(ctx, h.job.ID, &now, now); err != nil {
			t.Error(err)
		}
	}
	h.pauser.err = errors.New("provider did not answer")
	job, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: "qa", CallerSession: h.session(t, "builder")})
	if err != nil {
		t.Fatal(err)
	}
	if job.Pen != "qa" || len(job.PenQueue) != 0 || !strings.Contains(h.lastPost(t), "Click Pause again") {
		t.Fatalf("pen = %q queue = %+v last post = %q", job.Pen, job.PenQueue, h.lastPost(t))
	}
}

func TestResumeNamesAMemberItCannotReach(t *testing.T) {
	h := newPauseHarness(t)
	h.pause(t)
	h.pauser.stuck = h.session(t, "reviewer")
	if _, err := h.svc.ResumeJob(context.Background(), crewtest.Project, h.job.ID); err != nil {
		t.Fatal(err)
	}
	if got := h.lastPost(t); !strings.Contains(got, "held for @Reviewer") {
		t.Fatalf("last post = %q, want the unreachable member named", got)
	}
}

func TestUserActionOnAPausedJobSaysToResume(t *testing.T) {
	h := newPauseHarness(t)
	h.pause(t)
	_, err := h.svc.CallMember(context.Background(), crewtest.Project, h.job.ID, crewsvc.CallMemberInput{MemberID: "qa"})
	wantCode(t, "calling a member while paused", err, "CREW_JOB_PAUSED")
	if !strings.Contains(err.Error(), "Resume the crew first") {
		t.Fatalf("error = %v, want what the user can do", err)
	}
}

func TestMemberAskedInItsOwnChatMayAnswerInThePausedRoom(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	builder := h.session(t, "builder")
	h.pause(t)
	say := func(text string) error {
		_, err := h.svc.PostMessage(ctx, crewtest.Project, h.job.ID, crewsvc.PostInput{Text: text, CallerSession: builder})
		return err
	}
	wantCode(t, "unasked post", say("status"), "CREW_JOB_PAUSED")
	conv, err := h.store.CreateConversation(ctx, "conv-builder", domain.ConversationScopeSession, crewtest.Project, builder, h.now)
	if err != nil {
		t.Fatal(err)
	}
	h.now = h.now.Add(time.Second)
	if _, err := h.store.AppendUserMessage(ctx, conv.ID, builder, "gen-1", domain.ConversationMessage{
		ID: "m1", Text: "what is left?", Origin: domain.MessageOriginHuman, ClientMessageID: "c1",
	}, "t1", h.now); err != nil {
		t.Fatal(err)
	}
	if err := say("two tests are left"); err != nil {
		t.Fatalf("answering the user = %v", err)
	}
}

func TestConcurrentTaskUpdatesKeepBothChanges(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	for range 10 {
		task, err := h.svc.UpsertTask(ctx, crewtest.Project, h.job.ID, crewsvc.TaskInput{Title: "Ship"})
		if err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		for _, input := range []crewsvc.TaskInput{{ID: task.ID, State: domain.CrewTaskDone}, {ID: task.ID, AssigneeID: new("builder")}} {
			wg.Go(func() {
				if _, err := h.svc.UpsertTask(ctx, crewtest.Project, h.job.ID, input); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		job, err := h.svc.GetJob(ctx, crewtest.Project, h.job.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, saved := range job.Tasks {
			if saved.ID == task.ID && (saved.State != domain.CrewTaskDone || saved.AssigneeID != "builder") {
				t.Fatalf("task = %+v, want both updates", saved)
			}
		}
	}
}

func TestHandoffRestartsAMemberWhoseAgentExited(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	handoff := func(to string) {
		t.Helper()
		if _, err := h.svc.Handoff(ctx, crewtest.Project, h.job.ID, crewsvc.HandoffInput{ToMemberID: to}); err != nil {
			t.Fatal(err)
		}
	}
	handoff("qa")
	builder := h.session(t, "builder")
	rec, _, err := h.store.GetSession(ctx, builder)
	if err != nil {
		t.Fatal(err)
	}
	rec.Activity.State = domain.ActivityExited
	if err := h.store.UpdateSession(ctx, rec); err != nil {
		t.Fatal(err)
	}
	handoff("builder")
	if len(h.resumer.resumed) != 1 || h.resumer.resumed[0] != builder {
		t.Fatalf("restarted %v, want %s", h.resumer.resumed, builder)
	}
}

func TestResumeWakesAMemberOnlyASecondPauseStopped(t *testing.T) {
	h := newPauseHarness(t)
	h.pause(t)
	reviewer := h.session(t, "reviewer")
	h.now = h.now.Add(time.Minute)
	h.pauser.running = map[domain.SessionID]bool{reviewer: true}
	h.pause(t)
	if got := h.lastPost(t); got != "Stopped @Reviewer. Work continues when the crew resumes." {
		t.Fatalf("last post = %q", got)
	}
	before := h.relay.countFor(reviewer)
	if _, err := h.svc.ResumeJob(context.Background(), crewtest.Project, h.job.ID); err != nil {
		t.Fatal(err)
	}
	if got := h.relay.countFor(reviewer) - before; got != 1 {
		t.Fatalf("resume woke Reviewer %d times, want once", got)
	}
}

func TestResumePassesOnThePenOfAMemberThatEnded(t *testing.T) {
	h := newPauseHarness(t)
	ctx := context.Background()
	h.pause(t)
	rec, _, err := h.store.GetSession(ctx, h.session(t, "builder"))
	if err != nil {
		t.Fatal(err)
	}
	rec.IsTerminated = true
	if err := h.store.UpdateSession(ctx, rec); err != nil {
		t.Fatal(err)
	}
	job, err := h.svc.ResumeJob(ctx, crewtest.Project, h.job.ID)
	if err != nil || job.Pen != "" {
		t.Fatalf("pen = %q (%v), want it free", job.Pen, err)
	}
}
