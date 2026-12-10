package rules

import (
	"net/http"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func TestSQLMigrationsAndSQLCRules(t *testing.T) {
	sqlFiles := map[string][]byte{
		"migrations/001_init.sql": []byte(`-- +goose Up
CREATE TABLE crew_jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    phase TEXT NOT NULL
);
-- +goose Down
DROP TABLE crew_jobs;
`),
		"migrations/002_alter.sql": []byte(`-- +goose Up
ALTER TABLE crew_jobs ADD COLUMN approved_at TEXT NOT NULL DEFAULT '';
ALTER TABLE crew_jobs ADD COLUMN pen_member_id TEXT NOT NULL DEFAULT '';
`),
	}
	tables := ExtractSQLMigrations(sqlFiles)
	if len(tables) != 1 {
		t.Fatalf("expected 1 table, got %+v", tables)
	}
	if tables[0].Name != "crew_jobs" || len(tables[0].Columns) != 5 || tables[0].AddedColumns != 2 || tables[0].Line != 2 {
		t.Fatalf("unexpected table schema: %+v", tables[0])
	}

	queryFiles := map[string][]byte{
		"queries/crew_jobs.sql": []byte(`
-- name: GetCrewJob :one
SELECT id, phase FROM crew_jobs WHERE id = ?;

-- name: UpdateCrewJobApproval :exec
UPDATE crew_jobs SET phase = ?, approved_at = ? WHERE id = ?;
`),
	}
	queries := ExtractSQLCQueries(queryFiles)
	if len(queries) != 2 {
		t.Fatalf("expected 2 queries, got %+v", queries)
	}
	if queries[0].Name != "GetCrewJob" || queries[0].IsWrite || queries[0].Table != "crew_jobs" {
		t.Fatalf("unexpected read query: %+v", queries[0])
	}
	if queries[1].Name != "UpdateCrewJobApproval" || !queries[1].IsWrite || queries[1].Verb != "UPDATE" || queries[1].Table != "crew_jobs" {
		t.Fatalf("unexpected write query: %+v", queries[1])
	}

	// Store calls matching sqlc queries
	goFiles := []registry.ExtractedFile{
		{
			Path:     "backend/internal/storage/sqlite/store/crew_jobs_store.go",
			Language: "go",
			Package:  "internal/storage/sqlite/store",
			Calls: []registry.ExtractedCall{
				{CallerSymbol: "Store.ApproveCrewJob", CalleeName: "UpdateCrewJobApproval", Qualifier: "s.qw", Line: 248},
			},
		},
	}
	storeCalls := ExtractStoreQueryCalls(goFiles, queries)
	if len(storeCalls) != 1 || storeCalls[0].StoreSymbol != "Store.ApproveCrewJob" || storeCalls[0].QueryName != "UpdateCrewJobApproval" {
		t.Fatalf("unexpected storeCalls: %+v", storeCalls)
	}
}

func TestChiRoutesAndAPIClientMatching(t *testing.T) {
	ctrlSrc := []byte(`package controllers
import "github.com/go-chi/chi/v5"
type CrewController struct{}
func (c *CrewController) Register(r chi.Router) {
	r.Post("/projects/{id}/crew/jobs/{jobId}/approve", c.approvePlan)
	r.Route("/projects/{id}/crew", func(r chi.Router) {
		r.Get("/jobs", c.listJobs)
	})
}
`)
	routes := ExtractChiRoutes("backend/internal/httpd/controllers/crew.go", "internal/httpd/controllers", ctrlSrc)
	if len(routes) != 2 {
		t.Fatalf("expected 2 routes, got %+v", routes)
	}
	if routes[0].Method != http.MethodPost || routes[0].Handler != "CrewController.approvePlan" || routes[0].Line != 5 {
		t.Fatalf("unexpected route[0]: %+v", routes[0])
	}

	tsFiles := []registry.ExtractedFile{
		{
			Path:     "frontend/src/renderer/lib/crew/crew-daemon-client.ts",
			Language: "typescript",
			Calls: []registry.ExtractedCall{
				{
					CallerSymbol: "crewDaemonClient.approvePlan",
					Qualifier:    "apiClient",
					CalleeName:   "POST",
					FirstArg:     "/api/v1/projects/{id}/crew/jobs/{jobId}/approve",
					Line:         184,
				},
			},
		},
	}
	matches := MatchAPIClientCalls(tsFiles, routes)
	if len(matches) != 1 || matches[0].Route.Handler != "CrewController.approvePlan" {
		t.Fatalf("expected 1 matched API call, got %+v", matches)
	}
}

func TestElectronIPCAndOutsideCatalogue(t *testing.T) {
	sources := map[string][]byte{
		"frontend/src/shared/crew-approval.ts": []byte(`export const CREW_APPROVAL_SECRET_CHANNEL = "crew:approvalSecret";`),
		"frontend/src/main/crew-approval.ts":   []byte(`ipcMain.handle(CREW_APPROVAL_SECRET_CHANNEL, () => secret);`),
		"frontend/src/preload/crew-bridge.ts":  []byte(`contextBridge.exposeInMainWorld("aoCrewApproval", { getSecret: () => ipcRenderer.invoke(CREW_APPROVAL_SECRET_CHANNEL) });`),
		"frontend/src/renderer/lib/client.ts":  []byte(`const s = await window.aoCrewApproval.getSecret();`),
	}
	ipcs := ExtractElectronIPC(sources)
	if len(ipcs) != 1 || ipcs[0].Channel != "crew:approvalSecret" || ipcs[0].BridgeName != "aoCrewApproval" || ipcs[0].RendererFile != "frontend/src/renderer/lib/client.ts" {
		t.Fatalf("unexpected IPC matches: %+v", ipcs)
	}

	extMatches := MatchOutsideSystems([]registry.ExtractedFile{
		{
			Path:     "backend/internal/storage/sqlite/db.go",
			Language: "go",
			Package:  "internal/storage/sqlite",
			Imports:  []registry.ExtractedImport{{RawPath: "modernc.org/sqlite", Line: 10, External: true}},
		},
		{
			Path:     "frontend/src/main.ts",
			Language: "typescript",
			Package:  "frontend/src",
			Imports:  []registry.ExtractedImport{{RawPath: "@sentry/electron/main", Line: 4, External: true}},
		},
	})
	if len(extMatches) != 2 {
		t.Fatalf("expected 2 outside matches, got %+v", extMatches)
	}
}
