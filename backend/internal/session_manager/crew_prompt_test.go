package sessionmanager

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

// The daemon hands the manager the SQLite store itself; if it ever stops
// having the crew methods, members would silently lose their crew.
var _ crewStore = (*sqlite.Store)(nil)
var _ crewManageStore = (*sqlite.Store)(nil)

func TestCrewPromptReadsTheSeatFromTheDatabase(t *testing.T) {
	ctx := context.Background()
	store := sqlitetest.MustOpen(t)
	if err := store.UpsertProject(ctx, domain.ProjectRecord{ID: "proj", Path: t.TempDir(), Config: testRoleAgents()}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	created, err := store.CreateSession(ctx, domain.SessionRecord{
		ProjectID: "proj", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode, Mode: domain.SessionModeChat,
		Activity:  domain.Activity{State: domain.ActivityExited, LastActivityAt: now},
		CreatedAt: now, UpdatedAt: now, FirstSignalAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}
	m := New(Deps{Runtime: &fakeRuntime{}, Agents: fakeAgents{}, Workspace: &fakeWorkspace{}, Store: store, Messenger: &fakeMessenger{}, LookPath: func(string) (string, error) { return "/bin/true", nil }})
	if err := m.recordCrewSeat(ctx, ports.SpawnConfig{ProjectID: "proj", CrewMemberID: "qa"}, created.ID); err != nil {
		t.Fatal(err)
	}
	prompt, err := m.buildSystemPrompt(ctx, domain.KindWorker, "proj", created.ID, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(prompt, "You are QA") || !strings.Contains(prompt, "- Captain [Captain, reads]") {
		t.Fatalf("prompt over SQLite lacks the crew:\n%s", prompt)
	}
}

// crewTestStore adds a project's saved crew and the crew seats to the fake;
// a seatError makes every seat write fail.
type crewTestStore struct {
	*fakeStore
	crews     map[domain.ProjectID][]domain.CrewMember
	seats     map[domain.SessionID]string
	seatError error
}

func newCrewTestStore(st *fakeStore) *crewTestStore {
	return &crewTestStore{fakeStore: st, crews: map[domain.ProjectID][]domain.CrewMember{}, seats: map[domain.SessionID]string{}}
}

func (s *crewTestStore) CrewMembers(_ context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error) {
	return s.crews[projectID], nil
}

func (s *crewTestStore) RecordCrewSeat(_ context.Context, sessionID domain.SessionID, memberID string) error {
	if s.seatError != nil {
		return s.seatError
	}
	s.seats[sessionID] = memberID
	return nil
}

func (s *crewTestStore) CrewSeat(_ context.Context, sessionID domain.SessionID) (string, bool, error) {
	memberID, ok := s.seats[sessionID]
	return memberID, ok, nil
}

func TestCrewMemberSpawnKnowsItselfAndTheDefaultCrew(t *testing.T) {
	launcher := &recordingLauncher{}
	m, st, _ := newChatManager(t, launcher)
	crew := newCrewTestStore(st)
	m.store = crew
	sess, _, _, err := m.Spawn(context.Background(), ports.SpawnConfig{
		ProjectID: chatTestProject, Kind: domain.KindWorker, Harness: domain.HarnessCodex,
		RequestedMode: domain.SessionModeChat, CrewMemberID: "designer",
	})
	if err != nil {
		t.Fatal(err)
	}
	if seat := crew.seats[sess.ID]; seat != "designer" {
		t.Fatalf("seat = %v", seat)
	}
	prompt := launcher.started[0].SystemPrompt
	// The project never saved a crew, so the roster is the six defaults.
	for _, want := range []string{
		"## Your Crew", "You are Designer", "Designer (you) [writes]", "Open every design link you are given",
		"Captain [Captain, reads]", "- Builder [writes]", "- QA [writes]", "- Reviewer [reads]", "- PM [reads]",
		"Call on them for: figma.com, design, screen", "isn't running yet",
	} {
		if !strings.Contains(prompt, want) {
			t.Errorf("system prompt lacks %q:\n%s", want, prompt)
		}
	}
}

func TestCrewPromptIsRebuiltFromTheSeat(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	crew.seats["mer-5"] = "reviewer"
	restored, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-5", "", false)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"You are Reviewer", "leave changing files to the members who write", "Reviewer (you) [reads]"} {
		if !strings.Contains(restored, want) {
			t.Errorf("restored member lacks %q:\n%s", want, restored)
		}
	}
	plain, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-6", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(plain, "Your Crew") {
		t.Fatal("an ordinary session got a crew section")
	}
}

func TestCrewPromptFollowsTheSavedCrew(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	saved := domain.DefaultCrew()
	saved = append(saved[:3], saved[4]) // QA left the crew.
	saved[0].Name = "Skipper"
	crew.crews["mer"] = saved
	crew.seats["mer-1"] = "builder"
	crew.seats["mer-2"] = "qa"

	builder, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-1", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(builder, "- Skipper [Captain, reads]") || strings.Contains(builder, "- QA") {
		t.Fatalf("roster doesn't follow the saved crew:\n%s", builder)
	}
	gone, err := m.buildSystemPrompt(context.Background(), domain.KindWorker, "mer", "mer-2", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(gone, "Your Crew") {
		t.Fatal("a member who left the crew still got a crew section")
	}
}

func TestOnlyACrewSpawnRecordsASeat(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	if err := m.recordCrewSeat(context.Background(), ports.SpawnConfig{ProjectID: "mer"}, "mer-2"); err != nil || len(crew.seats) != 0 {
		t.Fatalf("an ordinary spawn recorded seats %v, %v", crew.seats, err)
	}
}

func TestAForkOfACrewMemberIsTheSameMember(t *testing.T) {
	launcher := &recordingLauncher{}
	m, st, _ := newChatManager(t, launcher)
	crew := newCrewTestStore(st)
	m.store = crew
	crew.seats["mer-0"] = "designer"
	fork, _, _, err := m.Spawn(context.Background(), ports.SpawnConfig{
		ProjectID: chatTestProject, Kind: domain.KindWorker, Harness: domain.HarnessCodex,
		RequestedMode: domain.SessionModeChat,
		Fork:          &ports.SpawnFork{SourceSessionID: "mer-0", StartPoint: "abc"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if crew.seats[fork.ID] != "designer" || !strings.Contains(launcher.started[0].SystemPrompt, "You are Designer") {
		t.Fatalf("fork's seat = %q; prompt:\n%s", crew.seats[fork.ID], launcher.started[0].SystemPrompt)
	}
	// A fork of an ordinary session is ordinary.
	if err := m.recordCrewSeat(context.Background(), ports.SpawnConfig{ProjectID: chatTestProject, Fork: &ports.SpawnFork{SourceSessionID: "mer-9"}}, "mer-7"); err != nil || len(crew.seats) != 2 {
		t.Fatalf("a fork of an ordinary session got a seat: %v, %v", crew.seats, err)
	}
}

func TestACrewStartFailsWhenItsSeatCantBeRecorded(t *testing.T) {
	launcher := &recordingLauncher{}
	m, st, _ := newChatManager(t, launcher)
	crew := newCrewTestStore(st)
	crew.seatError = errors.New("disk full")
	m.store = crew
	if _, _, _, err := m.Spawn(context.Background(), ports.SpawnConfig{
		ProjectID: chatTestProject, Kind: domain.KindWorker, Harness: domain.HarnessCodex,
		RequestedMode: domain.SessionModeChat, CrewMemberID: "designer",
	}); err == nil || !strings.Contains(err.Error(), "disk full") {
		t.Fatalf("spawn = %v; want the seat's error", err)
	}
	if len(launcher.started) != 0 {
		t.Fatal("an agent started without knowing it is on the crew")
	}
}

func TestASessionWithoutAProjectIsNeverOnACrew(t *testing.T) {
	m, st, _, _ := newManager()
	crew := newCrewTestStore(st)
	m.store = crew
	crew.seats["solo-1"] = "designer"
	if got := m.crewPrompt(context.Background(), "", "solo-1"); got != "" {
		t.Fatalf("a session with no project got a crew section:\n%s", got)
	}
}

func TestCrewJobPromptIncludesRoomRulesRecordsAndSupersedesReport(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	if err := st.UpsertProject(ctx, domain.ProjectRecord{ID: "proj", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.CreateCrewJob(ctx, domain.CrewJob{
		ID: "job-42", ProjectID: "proj", Title: "Dark mode", InputText: "Add dark mode",
		Phase: domain.CrewJobPhasePlanning, Branch: "crew/dark-mode",
		CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-d1", ProjectID: "proj", Kind: domain.CrewRecordDecision,
		Title: "Keep one theme menu", Status: "decided", Rationale: "Simpler UI",
		DecidedBy: domain.CrewDecidedByCrew, CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-f1", ProjectID: "proj", Kind: domain.CrewRecordFeature,
		Title: "Dark mode", Status: "building", DoneWhen: []string{"Contrast AA passes"},
		CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}

	m := &Manager{store: st, logger: slog.Default()}
	for _, tc := range []struct {
		sessID   domain.SessionID
		memberID string
		wants    []string
	}{
		{
			sessID: "proj-1", memberID: "captain",
			wants: []string{
				"Dark mode", "job-42", "crew/dark-mode",
				"Do NOT run `ao report`", "ao crew say", "ao crew plan",
				"D-1 (decided, by crew): Keep one theme menu", "Contrast AA passes",
			},
		},
		{
			sessID: "proj-2", memberID: "pm",
			wants: []string{
				"You are PM", "### PM Record Commands", "ao crew decide", "ao crew change", "ao crew feature",
				"Do NOT run `ao report`", "D-1 (decided, by crew)",
			},
		},
	} {
		created, err := st.CreateSession(ctx, domain.SessionRecord{
			ID: tc.sessID, ProjectID: "proj", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
			Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: now},
			CreatedAt: now, UpdatedAt: now,
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := m.recordCrewSeat(ctx, ports.SpawnConfig{ProjectID: "proj", CrewMemberID: tc.memberID, CrewJobID: "job-42"}, created.ID); err != nil {
			t.Fatal(err)
		}
		got := m.crewPrompt(ctx, "proj", created.ID)
		for _, want := range tc.wants {
			if !strings.Contains(got, want) {
				t.Errorf("member %s prompt missing %q:\n%s", tc.memberID, want, got)
			}
		}
	}
}

func TestCrewPromptIncludesRulesContextMemoryOrderCapAndRebuildsOnEdit(t *testing.T) {
	ctx := context.Background()
	st := sqlitetest.MustOpen(t)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	if err := st.UpsertProject(ctx, domain.ProjectRecord{ID: "proj", Path: t.TempDir(), RegisteredAt: now}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PutCrewProfile(ctx, "proj", domain.CrewProfile{
		Instructions: "Answer in British English. Never edit README.md.",
		Context: []domain.CrewContextItem{
			{ID: "arch", Kind: domain.CrewContextFile, Title: "Architecture", Target: "docs/architecture.md", Note: "start here"},
			{ID: "figma", Kind: domain.CrewContextLink, Title: "Editor", Target: "https://figma.com/design/1/editor", LinkKind: domain.CrewLinkFigma},
		},
		UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	rec, err := st.CreateCrewRecord(ctx, domain.CrewRecord{
		ID: "rec-d3", ProjectID: "proj", Kind: domain.CrewRecordDecision,
		Title: "Dark setting", Status: "decided", DecidedBy: domain.CrewDecidedByUser,
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}
	// Seed pinned note, PM note with record, archived note, and enough notes to exercise the 6,000-char cap.
	if _, err := st.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID: "m-archived", ProjectID: "proj", Text: "ARCHIVED SECRET DO NOT SHOW",
		Source: domain.CrewMemorySourceUser, Archived: true, CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID: "m-pinned", ProjectID: "proj", Text: "Pinned first rule note",
		Source: domain.CrewMemorySourceUser, Pinned: true, CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 35; i++ {
		if _, err := st.CreateCrewMemory(ctx, domain.CrewMemoryNote{
			ID:        "m-bulk-" + string(rune('a'+i%26)) + string(rune('0'+i/26)),
			ProjectID: "proj",
			Text:      strings.Repeat("x", 300),
			Source:    domain.CrewMemorySourceUser,
			CreatedAt: now, UpdatedAt: now,
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.CreateCrewMemory(ctx, domain.CrewMemoryNote{
		ID: "m-pm", ProjectID: "proj", Text: "PM learned note",
		Source: domain.CrewMemorySourcePM, SourceRecordID: rec.ID, CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}

	if err := st.CreateCrewJob(ctx, domain.CrewJob{
		ID: "job-1", ProjectID: "proj", Title: "Dark mode", InputText: "Dark mode",
		Phase: domain.CrewJobPhaseRunning, Branch: "crew/dark", CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}

	m := &Manager{store: st, logger: slog.Default()}
	jobSess, err := st.CreateSession(ctx, domain.SessionRecord{
		ProjectID: "proj", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: now},
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := m.recordCrewSeat(ctx, ports.SpawnConfig{ProjectID: "proj", CrewMemberID: "pm", CrewJobID: "job-1"}, jobSess.ID); err != nil {
		t.Fatal(err)
	}
	soloSess, err := st.CreateSession(ctx, domain.SessionRecord{
		ProjectID: "proj", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: now},
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := m.recordCrewSeat(ctx, ports.SpawnConfig{ProjectID: "proj", CrewMemberID: "designer"}, soloSess.ID); err != nil {
		t.Fatal(err)
	}
	unseatedSess, err := st.CreateSession(ctx, domain.SessionRecord{
		ProjectID: "proj", Kind: domain.KindWorker, Harness: domain.HarnessClaudeCode,
		Mode: domain.SessionModeChat, Activity: domain.Activity{State: domain.ActivityIdle, LastActivityAt: now},
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		t.Fatal(err)
	}

	// Unseated member gets nothing.
	if got := m.crewPrompt(ctx, "proj", unseatedSess.ID); got != "" {
		t.Fatalf("unseated session got prompt:\n%s", got)
	}

	// Both job and no-job variants include rules -> own instructions -> pinned context -> crew memory.
	for _, tc := range []struct {
		name   string
		sessID domain.SessionID
		isPM   bool
	}{
		{"job-variant", jobSess.ID, true},
		{"solo-variant", soloSess.ID, false},
	} {
		got := m.crewPrompt(ctx, "proj", tc.sessID)
		iRules := strings.Index(got, "### This Project's Crew Rules")
		iOwn := strings.Index(got, "Your instructions on this project:")
		iCtx := strings.Index(got, "### Pinned Context")
		iMem := strings.Index(got, "### Crew Memory")
		if iRules < 0 || iOwn < 0 || iCtx < 0 || iMem < 0 {
			t.Fatalf("%s missing section: rules=%d own=%d ctx=%d mem=%d\n%s", tc.name, iRules, iOwn, iCtx, iMem, got)
		}
		if iRules >= iOwn || iOwn >= iCtx || iCtx >= iMem {
			t.Fatalf("%s wrong section order: rules=%d own=%d ctx=%d mem=%d", tc.name, iRules, iOwn, iCtx, iMem)
		}
		if strings.Contains(got, "ARCHIVED SECRET DO NOT SHOW") {
			t.Fatalf("%s leaked archived memory note", tc.name)
		}
		for _, want := range []string{
			"Answer in British English.",
			"Architecture — docs/architecture.md — start here",
			"Read what's relevant before you start.",
			"Your crew rules above come first",
			"Pinned first rule note",
			"PM · D-1",
		} {
			if !strings.Contains(got, want) {
				t.Errorf("%s missing %q", tc.name, want)
			}
		}
		if tc.isPM && !strings.Contains(got, "ao crew remember") {
			t.Errorf("%s PM prompt missing ao crew remember instruction", tc.name)
		}
		// Memory notes section must respect the 6,000-character cap (35 * 300 = 10,500 chars without cap).
		memSection := got[iMem:]
		if len(memSection) > 7500 {
			t.Errorf("%s memory section too large (%d bytes); cap did not hold", tc.name, len(memSection))
		}
	}

	// Rebuilt on restore after editing crew rules.
	if _, err := st.PutCrewProfile(ctx, "proj", domain.CrewProfile{
		Instructions: "UPDATED RULE: Use tabs.",
		UpdatedAt:    now.Add(time.Minute),
	}); err != nil {
		t.Fatal(err)
	}
	rebuilt := m.crewPrompt(ctx, "proj", soloSess.ID)
	if !strings.Contains(rebuilt, "UPDATED RULE: Use tabs.") || strings.Contains(rebuilt, "Answer in British English.") {
		t.Fatalf("prompt did not rebuild after profile edit:\n%s", rebuilt)
	}
}
