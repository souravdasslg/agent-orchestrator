package crew

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/crew/crewtest"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

func newTestService(t *testing.T) (*Service, *crewtest.Spawns, string) {
	t.Helper()
	svc, spawns, _, dir := newTestServiceWithStore(t)
	return svc, spawns, dir
}

func newTestServiceWithStore(t *testing.T) (*Service, *crewtest.Spawns, *sqlite.Store, string) {
	t.Helper()
	store, dir := crewtest.NewStore(t)
	spawns := &crewtest.Spawns{}
	return New(store, spawns), spawns, store, dir
}

func errorCode(err error) string {
	var apiErr *apierr.Error
	if errors.As(err, &apiErr) {
		return apiErr.Code
	}
	return ""
}

const project = crewtest.Project

func TestListGivesTheDefaultsUntilTheFirstSave(t *testing.T) {
	svc, _, store, _ := newTestServiceWithStore(t)
	ctx := context.Background()
	crew, err := svc.List(ctx, project)
	if err != nil || len(crew) != 6 || crew[0].ID != "captain" || crew[5].ID != "pm" {
		t.Fatalf("defaults: %+v, %v", crew, err)
	}
	if _, err := svc.List(ctx, "missing"); errorCode(err) != "PROJECT_NOT_FOUND" {
		t.Fatalf("unknown project: %v", err)
	}
	// An archived project is gone, as it is for the project API, even with a
	// crew saved: archiving keeps the project's rows.
	if _, err := svc.Replace(ctx, project, crew); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ArchiveProject(ctx, string(project), time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.List(ctx, project); errorCode(err) != "PROJECT_NOT_FOUND" {
		t.Fatalf("archived project: %v", err)
	}
}

func TestReplaceSavesTheCrewInOrder(t *testing.T) {
	svc, _, _ := newTestService(t)
	ctx := context.Background()
	crew, _ := svc.List(ctx, project)
	crew[1].Name = "Pixel"
	// A new member comes without an id; the crew gives it one from its name.
	crew = append(crew, domain.CrewMember{
		Role: domain.CrewRoleMember, Name: " Docs ", Look: "blue.tuner",
		Access: domain.CrewAccessWrites, ImportedFrom: ".claude/agents/docs.md",
	})
	returned, err := svc.Replace(ctx, project, crew)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := svc.List(ctx, project)
	if err != nil || len(saved) != 7 {
		t.Fatalf("read back: %+v, %v", saved, err)
	}
	if saved[1].Name != "Pixel" {
		t.Fatalf("edited default: %+v", saved[1])
	}
	if saved[6].ID != "docs" || saved[6].Name != "Docs" || saved[6].ImportedFrom != ".claude/agents/docs.md" {
		t.Fatalf("added member: %+v", saved[6])
	}
	if returned[6].ID != "docs" {
		t.Fatalf("the save answered with %+v, not what it saved", returned[6])
	}
}

func TestReplaceRefusesABrokenCrew(t *testing.T) {
	svc, _, _ := newTestService(t)
	ctx := context.Background()
	twoCaptains := domain.DefaultCrew()
	twoCaptains[1].Role = domain.CrewRoleCaptain
	var invalid *apierr.Error
	if _, err := svc.Replace(ctx, project, twoCaptains); !errors.As(err, &invalid) || invalid.Code != "CREW_INVALID" || strings.Contains(invalid.Message, "invalid crew") {
		t.Fatalf("two captains: %v", err)
	}
	if crew, _ := svc.List(ctx, project); crew[1].Role != domain.CrewRoleMember {
		t.Fatal("a refused save changed the crew")
	}
	// The project is checked before the crew.
	if _, err := svc.Replace(ctx, "missing", twoCaptains); errorCode(err) != "PROJECT_NOT_FOUND" {
		t.Fatalf("unknown project: %v", err)
	}
}

func writeAgentFile(t *testing.T, dir, name, text string) {
	t.Helper()
	agents := filepath.Join(dir, ".claude", "agents")
	if err := os.MkdirAll(agents, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agents, name), []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestImportableReadsTheProjectsAgentFiles(t *testing.T) {
	svc, _, dir := newTestService(t)
	ctx := context.Background()
	if files, err := svc.Importable(ctx, project); err != nil || len(files) != 0 {
		t.Fatalf("no agents folder: %+v, %v", files, err)
	}
	if err := os.MkdirAll(filepath.Join(dir, ".claude", "agents", "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, text string) { writeAgentFile(t, dir, name, text) }
	write("qa.md", "\xef\xbb\xbf---\r\nname: qa-checker\r\ndescription: Runs the tests\r\ntools: Read, Bash\r\n---\r\nRun every test.\r\n\r\nReport failures.\r\n")
	write("no-front.md", "Just text.\n")
	write("no-name.md", "---\ndescription: Nameless\n---\nBody\n")
	write("broken.md", "---\nname: [unclosed\n---\nBody\n")
	write("notes.txt", "---\nname: notes\n---\n")
	write("binary.md", "---\nname: binary\n---\n\xff\xfe\x00")
	write("huge.md", "---\nname: huge\n---\n"+strings.Repeat("x", domain.MaxCrewInstructions+1))
	// Real agent files often have long names and multi-line descriptions
	// with examples; the import fits them to the crew's limits.
	longName := strings.Repeat("careful-", 8) + "reviewer"
	write("reviewer.md", "---\nname: "+longName+"\ndescription: |\n  "+strings.Repeat("Use this agent for a careful review. ", 12)+"\n  <example>user: review this</example>\n---\nReview with care.\n")

	files, err := svc.Importable(ctx, project)
	if err != nil {
		t.Fatal(err)
	}
	want := AgentFile{Path: ".claude/agents/qa.md", Name: "qa-checker", Description: "Runs the tests"}
	if len(files) != 2 || files[0] != want || files[1].Path != ".claude/agents/reviewer.md" {
		t.Fatalf("importable = %+v, want qa then reviewer", files)
	}
	long := files[1]
	if !strings.HasSuffix(long.Name, "…") || !strings.HasPrefix(long.Description, "Use this agent for a careful review.") || !strings.HasSuffix(long.Description, "…") || strings.Contains(long.Description, "example") {
		t.Fatalf("long file not fitted: %+v", long)
	}

	// Every file offered can be taken in.
	for _, file := range files {
		if _, err := svc.Import(ctx, project, file.Path, "blue.tuner"); err != nil {
			t.Fatalf("an offered file can't be imported: %s: %v", file.Path, err)
		}
	}
	crew, _ := svc.List(ctx, project)
	if len(crew) != 8 {
		t.Fatalf("crew after the imports: %+v", crew)
	}
	qa := crew[6]
	if qa.ID != "qa-checker" || qa.Name != "qa-checker" || qa.Role != domain.CrewRoleMember || qa.Access != domain.CrewAccessReads ||
		qa.Look != "blue.tuner" || qa.Description != "Runs the tests" || qa.Instructions != "Run every test.\n\nReport failures." || qa.ImportedFrom != ".claude/agents/qa.md" {
		t.Fatalf("imported member: %+v", qa)
	}
}

func TestImportTakesAFileInUnderAFreeName(t *testing.T) {
	svc, _, dir := newTestService(t)
	ctx := context.Background()
	writeAgentFile(t, dir, "qa.md", "---\nname: QA\ndescription: Tests\n---\nTest.\n")
	crew, err := svc.Import(ctx, project, ".claude/agents/qa.md", "blue.tuner")
	if err != nil {
		t.Fatal(err)
	}
	if added := crew[len(crew)-1]; added.Name != "QA 2" || added.ID != "qa-2" {
		t.Fatalf("a second QA = %+v", added)
	}
	for _, path := range []string{"../qa.md", ".claude/agents/../agents/qa.md", ".claude/agents/missing.md", ".claude/agents/", "qa.md"} {
		if _, err := svc.Import(ctx, project, path, "blue.tuner"); errorCode(err) != "CREW_AGENT_FILE_NOT_FOUND" {
			t.Errorf("import %q: %v", path, err)
		}
	}
	if _, err := svc.Import(ctx, "missing", ".claude/agents/qa.md", "blue.tuner"); errorCode(err) != "PROJECT_NOT_FOUND" {
		t.Fatalf("unknown project: %v", err)
	}
}

func TestStartSpawnsTheMemberAsAChatWorker(t *testing.T) {
	svc, sessions, _ := newTestService(t)
	ctx := context.Background()
	crew, _ := svc.List(ctx, project)
	crew[2].Harness, crew[2].Model = "codex", "gpt-5.6-sol"
	if _, err := svc.Replace(ctx, project, crew); err != nil {
		t.Fatal(err)
	}

	member, session, err := svc.Start(ctx, project, "builder", " Add the switch ")
	if err != nil || session.ID != crewtest.SessionID || member.ID != "builder" {
		t.Fatalf("start: %+v %+v, %v", member, session, err)
	}
	cfg := sessions.Config
	if cfg.ProjectID != project || cfg.Kind != domain.KindWorker || cfg.RequestedMode != domain.SessionModeChat {
		t.Fatalf("spawn config: %+v", cfg)
	}
	if cfg.Harness != domain.HarnessCodex || cfg.AgentConfig.Model != "gpt-5.6-sol" || cfg.DisplayName != "Builder" || cfg.Prompt != "Add the switch" {
		t.Fatalf("member settings didn't reach the spawn: %+v", cfg)
	}
	if cfg.CrewMemberID != "builder" {
		t.Fatalf("seat on the spawn = %q", cfg.CrewMemberID)
	}

	// A member can be named instead, in any case.
	if member, _, err := svc.Start(ctx, project, "bUILDER", ""); err != nil || member.ID != "builder" || sessions.Config.CrewMemberID != "builder" {
		t.Fatalf("start by name: %+v, %v", member, err)
	}

	if _, _, err := svc.Start(ctx, project, "nobody", ""); errorCode(err) != "CREW_MEMBER_NOT_FOUND" {
		t.Fatalf("unknown member: %v", err)
	}
}
