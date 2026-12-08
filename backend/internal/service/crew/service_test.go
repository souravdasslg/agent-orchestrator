package crew

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

type recordingSessions struct {
	ctx context.Context
	cfg ports.SpawnConfig
}

func (r *recordingSessions) Spawn(ctx context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	r.ctx, r.cfg = ctx, cfg
	return domain.Session{ID: "mer-1"}, 0, 0, nil
}

func newTestService(t *testing.T) (*Service, *recordingSessions, string) {
	t.Helper()
	store := sqlitetest.MustOpen(t)
	dir := t.TempDir()
	if err := store.UpsertProject(context.Background(), domain.ProjectRecord{ID: "mer", Path: dir, RegisteredAt: time.Now().UTC().Truncate(time.Second)}); err != nil {
		t.Fatal(err)
	}
	sessions := &recordingSessions{}
	return New(store, sessions), sessions, dir
}

func errorCode(err error) string {
	var apiErr *apierr.Error
	if errors.As(err, &apiErr) {
		return apiErr.Code
	}
	return ""
}

func TestListGivesTheDefaultsUntilTheFirstSave(t *testing.T) {
	svc, _, _ := newTestService(t)
	ctx := context.Background()
	crew, err := svc.List(ctx, "mer")
	if err != nil || len(crew) != 5 || crew[0].ID != "captain" || !crew[0].BuiltIn {
		t.Fatalf("defaults: %+v, %v", crew, err)
	}
	if _, err := svc.List(ctx, "missing"); errorCode(err) != "PROJECT_NOT_FOUND" {
		t.Fatalf("unknown project: %v", err)
	}
}

func TestReplaceSavesTheCrewAndOwnsTheBuiltInFlag(t *testing.T) {
	svc, _, _ := newTestService(t)
	ctx := context.Background()
	crew, _ := svc.List(ctx, "mer")
	crew[1].Name = "Pixel"
	crew = append(crew, domain.CrewMember{
		ID: "docs", Role: domain.CrewRoleMember, Name: "Docs", Look: "blue.tuner",
		Access: domain.CrewAccessWrites, BuiltIn: true, ImportedFrom: ".claude/agents/docs.md",
	})
	if _, err := svc.Replace(ctx, "mer", crew); err != nil {
		t.Fatal(err)
	}
	saved, err := svc.List(ctx, "mer")
	if err != nil || len(saved) != 6 {
		t.Fatalf("read back: %+v, %v", saved, err)
	}
	if saved[1].Name != "Pixel" || !saved[1].BuiltIn {
		t.Fatalf("edited default: %+v", saved[1])
	}
	if saved[5].BuiltIn || saved[5].ImportedFrom != ".claude/agents/docs.md" {
		t.Fatalf("a new member claimed to be built in: %+v", saved[5])
	}
}

func TestReplaceRefusesABrokenCrewOrALostCaptain(t *testing.T) {
	svc, _, _ := newTestService(t)
	ctx := context.Background()

	twoCaptains := domain.DefaultCrew()
	twoCaptains[1].Role = domain.CrewRoleCaptain
	if _, err := svc.Replace(ctx, "mer", twoCaptains); errorCode(err) != "CREW_INVALID" {
		t.Fatalf("two captains: %v", err)
	}

	// Promoting another member to Captain drops the crew's own Captain.
	newCaptain := domain.DefaultCrew()[1:]
	newCaptain[0].Role = domain.CrewRoleCaptain
	if _, err := svc.Replace(ctx, "mer", newCaptain); errorCode(err) != "CREW_CAPTAIN_REQUIRED" {
		t.Fatalf("lost captain: %v", err)
	}
	if crew, _ := svc.List(ctx, "mer"); len(crew) != 5 {
		t.Fatalf("a refused save changed the crew: %d members", len(crew))
	}
}

func TestImportableReadsTheProjectsAgentFiles(t *testing.T) {
	svc, _, dir := newTestService(t)
	ctx := context.Background()
	if files, err := svc.Importable(ctx, "mer"); err != nil || len(files) != 0 {
		t.Fatalf("no agents folder: %+v, %v", files, err)
	}
	agents := filepath.Join(dir, ".claude", "agents")
	if err := os.MkdirAll(filepath.Join(agents, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(agents, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("qa.md", "\xef\xbb\xbf---\r\nname: qa-checker\r\ndescription: Runs the tests\r\ntools: Read, Bash\r\n---\r\nRun every test.\r\n\r\nReport failures.\r\n")
	write("no-front.md", "Just text.\n")
	write("no-name.md", "---\ndescription: Nameless\n---\nBody\n")
	write("broken.md", "---\nname: [unclosed\n---\nBody\n")
	write("notes.txt", "---\nname: notes\n---\n")
	write("huge.md", "---\nname: huge\n---\n"+strings.Repeat("x", domain.MaxCrewInstructions+1))
	// Real agent files often have long names and multi-line descriptions
	// with examples; the import fits them to the crew's limits.
	longName := strings.Repeat("careful-", 8) + "reviewer"
	write("reviewer.md", "---\nname: "+longName+"\ndescription: |\n  "+strings.Repeat("Use this agent for a careful review. ", 12)+"\n  <example>user: review this</example>\n---\nReview with care.\n")

	files, err := svc.Importable(ctx, "mer")
	if err != nil {
		t.Fatal(err)
	}
	want := AgentFile{Path: ".claude/agents/qa.md", Name: "qa-checker", Description: "Runs the tests", Instructions: "Run every test.\n\nReport failures."}
	if len(files) != 2 || files[0] != want || files[1].Path != ".claude/agents/reviewer.md" {
		t.Fatalf("importable = %+v, want qa then reviewer", files)
	}
	long := files[1]
	if !strings.HasSuffix(long.Name, "…") || !strings.HasPrefix(long.Description, "Use this agent for a careful review.") || !strings.HasSuffix(long.Description, "…") || strings.Contains(long.Description, "example") {
		t.Fatalf("long file not fitted: %+v", long)
	}

	// Every file offered can be added to the crew and saved as the app adds it.
	crew := domain.DefaultCrew()
	for index, file := range files {
		crew = append(crew, domain.CrewMember{
			ID: fmt.Sprintf("imported-%d", index), Role: domain.CrewRoleMember, Name: file.Name, Look: "blue.tuner",
			Description: file.Description, Instructions: file.Instructions, Access: domain.CrewAccessReads, ImportedFrom: file.Path,
		})
	}
	if _, err := svc.Replace(ctx, "mer", crew); err != nil {
		t.Fatalf("an offered file can't be saved: %v", err)
	}
}

func TestStartSpawnsTheMemberAsAChatWorker(t *testing.T) {
	svc, sessions, _ := newTestService(t)
	ctx := context.Background()
	crew, _ := svc.List(ctx, "mer")
	crew[2].Harness, crew[2].Model = "codex", "gpt-5.6-sol"
	if _, err := svc.Replace(ctx, "mer", crew); err != nil {
		t.Fatal(err)
	}

	session, err := svc.Start(ctx, "mer", "builder", " Add the switch ")
	if err != nil || session.ID != "mer-1" {
		t.Fatalf("start: %+v, %v", session, err)
	}
	cfg := sessions.cfg
	if cfg.ProjectID != "mer" || cfg.Kind != domain.KindWorker || cfg.RequestedMode != domain.SessionModeChat {
		t.Fatalf("spawn config: %+v", cfg)
	}
	if cfg.Harness != domain.HarnessCodex || cfg.AgentConfig.Model != "gpt-5.6-sol" || cfg.DisplayName != "Builder" || cfg.Prompt != "Add the switch" {
		t.Fatalf("member settings didn't reach the spawn: %+v", cfg)
	}
	if project, member, ok := sessionmanager.CrewMemberFromContext(sessions.ctx); !ok || project != "mer" || member != "builder" {
		t.Fatalf("seat on the spawn = %q %q %v", project, member, ok)
	}

	if _, err := svc.Start(ctx, "mer", "nobody", ""); errorCode(err) != "CREW_MEMBER_NOT_FOUND" {
		t.Fatalf("unknown member: %v", err)
	}
}
