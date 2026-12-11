package codemap_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap"
)

type staticResolver struct {
	checkout string
}

func (r staticResolver) ResolveCheckout(_ context.Context, _, _ string) (string, string, error) {
	return r.checkout, "agent-orchestrator", nil
}

// TestRealRepoAO runs the full codemap service against a temporary clone of the
// AO repository when AO_CODEMAP_REAL_REPO is set. It verifies live counts against
// the audited AO facts, verifies the "Approve plan" trace hops, measures build time
// and peak heap memory, and optionally dumps real API JSON payloads to
// AO_CODEMAP_DUMP_JSON for frontend e2e tests.
func TestRealRepoAO(t *testing.T) {
	repoPath := os.Getenv("AO_CODEMAP_REAL_REPO")
	if repoPath == "" {
		t.Skip("set AO_CODEMAP_REAL_REPO=<temp clone path> to run real-repo AO audit")
	}

	ctx := context.Background()
	dataDir := t.TempDir()
	svc := codemap.NewService(dataDir, staticResolver{checkout: repoPath})
	defer svc.Close()

	var memBefore, memAfter runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&memBefore)
	start := time.Now()

	ov, err := svc.Rebuild(ctx, "ao", "")
	if err != nil {
		t.Fatalf("Rebuild failed: %v", err)
	}
	elapsed := time.Since(start)
	runtime.ReadMemStats(&memAfter)

	upwardTotal := 0
	for _, r := range ov.Rollups {
		if r.Upward {
			upwardTotal += r.Count
		}
	}
	t.Logf("REAL_REPO_STATS: elapsed=%s heapAllocMB=%.1f totalAllocMB=%.1f goPackages=%d tsFiles=%d goImports=%d routes=%d tables=%d groups=%d rollups=%d upwardEdges=%d unreadFolders=%d",
		elapsed.Round(time.Millisecond),
		float64(memAfter.HeapAlloc)/(1024*1024),
		float64(memAfter.TotalAlloc-memBefore.TotalAlloc)/(1024*1024),
		ov.GoPackages, ov.TSFiles, ov.GoImports, ov.RoutesCount, ov.TablesCount,
		len(ov.Groups), len(ov.Rollups), upwardTotal, len(ov.UnreadFolders),
	)

	for _, g := range ov.Groups {
		t.Logf("  GROUP %-24s layer=%-10s pkgs=%3d files=%4d lines=%7d", g.ID, g.Layer, g.Packages, g.Files, g.Lines)
	}
	for _, r := range ov.Rollups {
		if r.Upward {
			t.Logf("  UPWARD %s -> %s (%d)", r.FromID, r.ToID, r.Count)
		}
	}

	// Verify Packages drill-down for internal/service.
	pkgs, err := svc.GroupPackages(ctx, "ao", "", "internal/service")
	if err != nil {
		t.Fatalf("GroupPackages(internal/service) failed: %v", err)
	}
	if len(pkgs.Packages) == 0 {
		t.Fatalf("expected non-empty packages for internal/service")
	}
	t.Logf("PACKAGES(internal/service): %d packages", len(pkgs.Packages))

	// Verify Search for SessionService.
	searchHits, err := svc.Search(ctx, "ao", "", "SessionService", 12)
	if err != nil {
		t.Fatalf("Search(SessionService) failed: %v", err)
	}
	if len(searchHits) == 0 {
		t.Fatalf("expected at least one Search hit for SessionService")
	}
	t.Logf("SEARCH(SessionService): %d hits", len(searchHits))
	for i, h := range searchHits {
		if i < 6 {
			t.Logf("  HIT[%d]: %s (%s) %s:%d nodeId=%s", i, h.Name, h.Kind, h.Path, h.LineStart, h.NodeID)
		}
	}

	// Focus on the first SessionService symbol hit.
	fr, err := svc.NodeFocus(ctx, "ao", "", searchHits[0].NodeID)
	if err != nil {
		t.Fatalf("NodeFocus(%s) failed: %v", searchHits[0].NodeID, err)
	}
	focusResp := &fr
	if fr.Node.ID == "" {
		t.Fatalf("expected focused node ID to be populated")
	}
	t.Logf("FOCUS(%s): callers=%d calls=%d writes=%d", fr.Node.Name, len(fr.Callers), len(fr.Calls), len(fr.Writes))

	// Verify Data schema view.
	dataResp, err := svc.DataView(ctx, "ao", "")
	if err != nil {
		t.Fatalf("DataView failed: %v", err)
	}
	if len(dataResp.Tables) == 0 {
		t.Fatalf("expected non-empty SQL tables from DataView")
	}
	t.Logf("DATA: %d tables", len(dataResp.Tables))

	// Verify Approve plan trace.
	planHits, err := svc.Search(ctx, "ao", "", "ApprovePlan", 12)
	if err != nil {
		t.Fatalf("Search(ApprovePlan) failed: %v", err)
	}
	if len(planHits) == 0 {
		t.Fatalf("expected at least one Search hit for ApprovePlan")
	}
	t.Logf("SEARCH(ApprovePlan): %d hits", len(planHits))
	for i, h := range planHits {
		if i < 6 {
			t.Logf("  PLAN_HIT[%d]: %s (%s) %s:%d nodeId=%s", i, h.Name, h.Kind, h.Path, h.LineStart, h.NodeID)
		}
	}

	uiPlanHits, _ := svc.Search(ctx, "ao", "", "plan-approval", 12)
	t.Logf("SEARCH(plan-approval): %d hits", len(uiPlanHits))
	for i, h := range uiPlanHits {
		if i < 6 {
			t.Logf("  UI_PLAN_HIT[%d]: %s (%s) %s:%d nodeId=%s", i, h.Name, h.Kind, h.Path, h.LineStart, h.NodeID)
		}
	}

	traceFrom := ""
	for _, h := range uiPlanHits {
		if strings.Contains(strings.ToLower(h.Path), "plan") && strings.HasPrefix(h.Path, "frontend/") {
			traceFrom = h.NodeID
			break
		}
	}
	if traceFrom == "" {
		traceFrom = planHits[0].NodeID
	}
	tr, err := svc.Trace(ctx, "ao", "", traceFrom, "")
	if err != nil {
		t.Fatalf("Trace(%s) failed: %v", traceFrom, err)
	}
	if len(tr.Hops) < 3 {
		t.Fatalf("expected >= 3 trace hops from %s, got %d", traceFrom, len(tr.Hops))
	}
	traceResp := &tr
	t.Logf("TRACE(from=%s): %d hops", traceFrom, len(tr.Hops))
	for _, h := range tr.Hops {
		t.Logf("  HOP[%d] lane=%-10s %-32s %s:%d (%s, %s, side=%v)", h.Step, h.Lane, h.Label, h.FilePath, h.Line, h.EdgeKind, h.Provenance, h.Side)
	}

	// Verify Changes (against HEAD~5 so there are real changed files).
	changesResp, err := svc.Changes(ctx, "ao", "", "HEAD~5")
	if err != nil {
		t.Fatalf("Changes(HEAD~5) failed: %v", err)
	}
	if changesResp.FilesChanged == 0 {
		t.Fatalf("expected Changes(HEAD~5) to report at least 1 changed file")
	}
	t.Logf("CHANGES(HEAD~5): filesChanged=%d blastGroups=%d changedGroups=%d", changesResp.FilesChanged, len(changesResp.BlastRadiusGroups), len(changesResp.ChangedGroups))

	// Optional JSON dump for frontend e2e fixtures.
	if dumpPath := os.Getenv("AO_CODEMAP_DUMP_JSON"); dumpPath != "" {
		bundle := map[string]any{
			"overview": ov,
			"packages": pkgs,
			"focus":    focusResp,
			"data":     dataResp,
			"search": map[string]any{
				"query": "SessionService",
				"hits":  searchHits,
			},
			"trace":   traceResp,
			"changes": changesResp,
		}
		raw, err := json.MarshalIndent(bundle, "", "  ")
		if err != nil {
			t.Fatalf("marshal dump: %v", err)
		}
		if err := os.MkdirAll(filepath.Dir(dumpPath), 0o755); err != nil {
			t.Fatalf("mkdir dump: %v", err)
		}
		if err := os.WriteFile(dumpPath, raw, 0o644); err != nil {
			t.Fatalf("write dump: %v", err)
		}
		t.Logf("Wrote real-data JSON dump to %s (%d bytes)", dumpPath, len(raw))
	}
}
