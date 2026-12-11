package codemap

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestTraceEngineEndToEndAcrossTSIPCRouteServiceStoreSQL(t *testing.T) {
	ctx := context.Background()
	repo := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		full := filepath.Join(repo, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	mustWrite("backend/go.mod", "module example.com/traceapp/backend\n\ngo 1.24\n")
	mustWrite("backend/internal/storage/sqlite/migrations/001.sql", "-- +goose Up\nCREATE TABLE crew_jobs (id TEXT PRIMARY KEY, phase TEXT NOT NULL);\n")
	mustWrite("backend/internal/storage/sqlite/queries/crew_jobs.sql", "-- name: UpdateCrewJobApproval :exec\nUPDATE crew_jobs SET phase = ? WHERE id = ?;\n")
	mustWrite("backend/internal/storage/sqlite/gen/queries.go", "package gen\ntype Queries struct{}\nfunc (q *Queries) UpdateCrewJobApproval() error { return nil }\n")
	mustWrite("backend/internal/storage/sqlite/store/crew_jobs_store.go", `package store
import "example.com/traceapp/backend/internal/storage/sqlite/gen"
type Store struct { qw *gen.Queries }
func (s *Store) ApproveCrewJob(id string) error { return s.qw.UpdateCrewJobApproval() }
`)
	mustWrite("backend/internal/service/crew/jobs.go", `package crew
import "example.com/traceapp/backend/internal/storage/sqlite/store"
type Service struct { store *store.Store }
func (s *Service) ApprovePlan(id string) error { return s.store.ApproveCrewJob(id) }
`)
	mustWrite("backend/internal/httpd/controllers/crew.go", `package controllers
import (
	"net/http"
	"github.com/go-chi/chi/v5"
	"example.com/traceapp/backend/internal/service/crew"
)
type CrewController struct { Svc *crew.Service }
func (c *CrewController) Register(r chi.Router) {
	r.Post("/projects/{id}/crew/jobs/{jobId}/approve", c.approvePlan)
}
func (c *CrewController) approvePlan(w http.ResponseWriter, r *http.Request) {
	_ = c.Svc.ApprovePlan("j1")
}
`)
	mustWrite("frontend/src/shared/crew-approval.ts", `export const CREW_APPROVAL_SECRET_CHANNEL = "crew:approvalSecret";`)
	mustWrite("frontend/src/main/crew-approval.ts", `ipcMain.handle(CREW_APPROVAL_SECRET_CHANNEL, () => "sec");`)
	mustWrite("frontend/src/preload/crew-bridge.ts", `contextBridge.exposeInMainWorld("aoCrewApproval", { getSecret: () => ipcRenderer.invoke(CREW_APPROVAL_SECRET_CHANNEL) });`)
	mustWrite("frontend/src/renderer/lib/crew/crew-daemon-client.ts", `
export const crewDaemonClient = {
	async approvePlan(jobId: string) {
		const secret = await window.aoCrewApproval.getSecret();
		return apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/approve", { headers: { s: secret } });
	}
};
`)
	mustWrite("frontend/src/renderer/hooks/useCrew.ts", `
import { crewDaemonClient } from "../lib/crew/crew-daemon-client";
export function useApproveCrewPlan() {
	return crewDaemonClient.approvePlan("j1");
}
`)
	mustWrite("frontend/src/renderer/components/studio/floor/PlanCard.tsx", `
import { useApproveCrewPlan } from "../../../hooks/useCrew";
export function PlanCard() {
	return useApproveCrewPlan();
}
`)

	for _, args := range [][]string{{"init", "-q"}, {"add", "."}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	st, err := OpenStore(t.TempDir(), "proj-trace", repo)
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	defer st.Close()
	if _, err := BuildFull(ctx, st, repo, nil); err != nil {
		t.Fatalf("BuildFull: %v", err)
	}

	res, err := ComputeTrace(ctx, st, "PlanCard", "")
	if err != nil {
		t.Fatalf("ComputeTrace: %v", err)
	}
	if len(res.Hops) < 8 {
		t.Fatalf("expected >= 8 hops (TS -> IPC -> route -> handler -> service -> store -> SQL), got %d: %+v", len(res.Hops), res.Hops)
	}

	wantSubstrings := []string{
		"PlanCard.tsx",
		"useCrew.ts",
		"crew-daemon-client.ts",
		"crew-approval.ts",
		"crew.go",
		"jobs.go",
		"crew_jobs_store.go",
		"crew_jobs.sql",
	}
	for _, want := range wantSubstrings {
		found := false
		for _, h := range res.Hops {
			if strings.Contains(h.FilePath, want) && h.Line > 0 {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("missing expected trace hop containing %q in %+v", want, res.Hops)
		}
	}

	// Main hops must progress monotonically along architectural lanes.
	laneRank := map[string]int{"renderer": 0, "desktop": 1, "entry": 2, "services": 3, "adapters": 4, "storage": 5, "database": 6}
	prevRank := -1
	for _, h := range res.Hops {
		if h.Side {
			continue
		}
		rank, ok := laneRank[h.Lane]
		if !ok {
			t.Errorf("unknown lane %q on hop %d", h.Lane, h.Step)
			continue
		}
		if rank < prevRank {
			t.Errorf("main hop %d (%s) regressed from lane rank %d to %d", h.Step, h.Label, prevRank, rank)
		}
		prevRank = rank
	}
}
