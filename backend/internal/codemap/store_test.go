package codemap

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStoreOpenSchemaAndRebuildOnVersionChange(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	checkout := filepath.Join(dataDir, "repo")

	dbPath := DatabasePath(dataDir, "proj-1", checkout)
	if !strings.HasPrefix(dbPath, filepath.Join(dataDir, "codemap", "proj-1")) {
		t.Fatalf("unexpected dbPath: %s", dbPath)
	}

	st, err := OpenStoreAtPath(dbPath, 1)
	if err != nil {
		t.Fatalf("OpenStoreAtPath v1: %v", err)
	}
	if err := st.SetMeta(ctx, "commit", "abc123"); err != nil {
		t.Fatalf("SetMeta: %v", err)
	}
	val, ok, err := st.GetMeta(ctx, "commit")
	if err != nil || !ok || val != "abc123" {
		t.Fatalf("GetMeta = (%q, %v, %v), want (abc123, true, nil)", val, ok, err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	// Reopening at a bumped schema version must clear and recreate tables cleanly.
	st2, err := OpenStoreAtPath(dbPath, 2)
	if err != nil {
		t.Fatalf("OpenStoreAtPath v2: %v", err)
	}
	defer st2.Close()
	_, ok, err = st2.GetMeta(ctx, "commit")
	if err != nil {
		t.Fatalf("GetMeta after version bump: %v", err)
	}
	if ok {
		t.Fatalf("expected old meta to be cleared after schema version change")
	}
}

func TestStoreRecoversFromDamagedFile(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	dbPath := DatabasePath(dataDir, "proj-corrupt", "/tmp/worktree-a")
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbPath, []byte("not a valid sqlite database file!!!"), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := OpenStoreAtPath(dbPath, SchemaVersion)
	if err != nil {
		t.Fatalf("expected damaged db to be recreated, got: %v", err)
	}
	defer st.Close()
	if err := st.SetMeta(ctx, "recovered", "yes"); err != nil {
		t.Fatalf("SetMeta after recovery: %v", err)
	}
	v, ok, err := st.GetMeta(ctx, "recovered")
	if err != nil || !ok || v != "yes" {
		t.Fatalf("GetMeta = (%q, %v, %v)", v, ok, err)
	}
}

func TestStoreFactsRollupsRulesAndFTS5Search(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	st, err := OpenStore(dataDir, "proj-fts", "/tmp/repo-fts")
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	defer st.Close()

	files := []FileRecord{
		{Path: "backend/internal/service/crew/jobs.go", Language: "go", Hash: "h1", Lines: 730, Parsed: true, GroupID: "internal/service", Pkg: "internal/service/crew"},
		{Path: "backend/internal/storage/sqlite/queries/crew_jobs.sql", Language: "sql", Hash: "h2", Lines: 170, Parsed: true, GroupID: "internal/storage", Pkg: "internal/storage/sqlite/queries"},
	}
	nodes := []NodeRecord{
		{ID: "sym:service/crew:ApprovePlan", Kind: NodeKindSymbol, Name: "Service.ApprovePlan", Path: "backend/internal/service/crew/jobs.go", LineStart: 403, LineEnd: 472, Precision: PrecisionResolved, Source: "go/ast", Pkg: "internal/service/crew", GroupID: "internal/service", Layer: "Services"},
		{ID: "table:crew_jobs", Kind: NodeKindTable, Name: "crew_jobs", Path: "backend/internal/storage/sqlite/migrations/crew_jobs.sql", LineStart: 32, Precision: PrecisionResolved, Source: "sql-migration", GroupID: "internal/storage", Layer: "Storage"},
		{ID: "query:UpdateCrewJobApproval", Kind: NodeKindQuery, Name: "UpdateCrewJobApproval", Path: "backend/internal/storage/sqlite/queries/crew_jobs.sql", LineStart: 59, Precision: PrecisionResolved, Source: "sqlc", GroupID: "internal/storage", Layer: "Storage"},
	}
	edges := []EdgeRecord{
		{
			Kind:      EdgeKindWrite,
			FromID:    "query:UpdateCrewJobApproval",
			ToID:      "table:crew_jobs",
			Count:     1,
			Precision: PrecisionResolved,
			Source:    "sqlc",
			Evidence:  []EvidenceRecord{{FilePath: "backend/internal/storage/sqlite/queries/crew_jobs.sql", Line: 59, Detail: "UPDATE crew_jobs"}},
		},
	}

	if err := st.ReplaceAllFacts(ctx, files, nodes, edges); err != nil {
		t.Fatalf("ReplaceAllFacts: %v", err)
	}

	hashes, err := st.FileHashes(ctx)
	if err != nil || hashes["backend/internal/service/crew/jobs.go"] != "h1" {
		t.Fatalf("FileHashes = %v, %v", hashes, err)
	}

	listedEdges, err := st.ListEdges(ctx, "query:UpdateCrewJobApproval", "", EdgeKindWrite)
	if err != nil || len(listedEdges) != 1 || len(listedEdges[0].Evidence) != 1 || listedEdges[0].Evidence[0].Line != 59 {
		t.Fatalf("ListEdges = %+v, %v", listedEdges, err)
	}

	// FTS5 search
	hits, err := st.Search(ctx, "crew_jobs", 10)
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(hits) == 0 || hits[0].Name != "crew_jobs" {
		t.Fatalf("expected crew_jobs as top hit, got %+v", hits)
	}

	// Rollups
	if err := st.ReplaceRollups(ctx, []RollupRecord{
		{Scope: "group", FromID: "internal/service", ToID: "internal/httpd", Kind: EdgeKindImport, Count: 24, Upward: true},
	}); err != nil {
		t.Fatalf("ReplaceRollups: %v", err)
	}
	rollups, err := st.ListRollups(ctx, "group")
	if err != nil || len(rollups) != 1 || !rollups[0].Upward || rollups[0].Count != 24 {
		t.Fatalf("ListRollups = %+v, %v", rollups, err)
	}

	// Layer rules: user rules precede defaults
	if err := st.ReplaceLayerRules(ctx, LayerRuleDefault, []LayerRule{
		{Glob: "internal/service/**", Layer: "Services", Origin: LayerRuleDefault, Priority: 10},
	}); err != nil {
		t.Fatalf("ReplaceLayerRules: %v", err)
	}
	if err := st.UpsertLayerRule(ctx, LayerRule{Glob: "internal/service/**", Layer: "Core", Origin: LayerRuleUser, Priority: 100}); err != nil {
		t.Fatalf("UpsertLayerRule: %v", err)
	}
	rules, err := st.ListLayerRules(ctx)
	if err != nil || len(rules) != 2 || rules[0].Origin != LayerRuleUser || rules[0].Layer != "Core" {
		t.Fatalf("ListLayerRules = %+v, %v", rules, err)
	}

	// Reset preserving user rules
	if err := st.Reset(ctx, true); err != nil {
		t.Fatalf("Reset: %v", err)
	}
	rulesAfter, err := st.ListLayerRules(ctx)
	if err != nil || len(rulesAfter) != 1 || rulesAfter[0].Origin != LayerRuleUser {
		t.Fatalf("expected user rule preserved after Reset, got %+v, %v", rulesAfter, err)
	}

	// Batch GetNodesByIDs returns requested nodes in one query.
	if err := st.ReplaceAllFacts(ctx, nil, []NodeRecord{
		{ID: "n:1", Kind: NodeKindSymbol, Name: "Alpha", Path: "a.go", LineStart: 1, Precision: PrecisionResolved},
		{ID: "n:2", Kind: NodeKindSymbol, Name: "Beta", Path: "b.go", LineStart: 2, Precision: PrecisionResolved},
	}, nil); err != nil {
		t.Fatalf("ReplaceAllFacts: %v", err)
	}
	gotBatch, err := st.GetNodesByIDs(ctx, []string{"n:1", "n:2", "n:1", "missing"})
	if err != nil || len(gotBatch) != 2 || gotBatch["n:1"].Name != "Alpha" || gotBatch["n:2"].Name != "Beta" {
		t.Fatalf("GetNodesByIDs = %+v, %v", gotBatch, err)
	}
}
