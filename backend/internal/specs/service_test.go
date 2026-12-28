package specs_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

const secret = "spec-secret-123"

// newSpecProject returns a project whose folder must still be empty when the test ends.
func newSpecProject(t *testing.T) (*sqlite.Store, *specs.Service, string) {
	t.Helper()
	st, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })
	dir := t.TempDir()
	t.Cleanup(func() {
		if t.Failed() {
			return
		}
		entries, err := os.ReadDir(dir)
		require.NoError(t, err)
		require.Empty(t, entries, "a spec change wrote into the project folder")
	})
	addProject(t, st, "proj-spec", dir)
	return st, specs.NewService(st, specs.WithApprovalSecret(secret)), dir
}

func addProject(t *testing.T, st *sqlite.Store, id, dir string) {
	t.Helper()
	require.NoError(t, st.UpsertProject(context.Background(), domain.ProjectRecord{
		ID:           id,
		Path:         dir,
		RegisteredAt: time.Now().UTC().Truncate(time.Second),
	}))
}

func createSpec(t *testing.T, svc *specs.Service, input specs.CreateSpecInput) specs.SpecWriteResult {
	t.Helper()
	res, err := svc.CreateFeature(context.Background(), "proj-spec", input, secret)
	require.NoError(t, err)
	return res
}

func requireCode(t *testing.T, err error, code string) {
	t.Helper()
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, code, apiErr.Code)
}

func TestSpecVersionsFromCreateToRevert(t *testing.T) {
	ctx := context.Background()
	_, svc, _ := newSpecProject(t)
	events, stop := svc.Subscribe("proj-spec")
	defer stop()

	_, err := svc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{Title: "CSV export"}, "wrong-secret")
	requireCode(t, err, "SPEC_USER_ONLY")

	created := createSpec(t, svc, specs.CreateSpecInput{
		Area:         "reports",
		Title:        "CSV export",
		Status:       specs.StatusPlanned,
		Requirements: []specs.Requirement{{ID: "R-1", Text: "Any report exports as CSV"}},
	})
	require.Equal(t, "F-1", created.FeatureID)
	require.Equal(t, "specs/features/reports/csv-export.md", created.Path)
	require.Equal(t, 1, created.Version)
	require.Equal(t, "proj-spec", (<-events).ProjectID)

	file, err := svc.GetFile(ctx, "proj-spec", created.Path)
	require.NoError(t, err)
	require.Equal(t, created.Hash, file.Hash)
	building := strings.Replace(file.Raw, "planned", "building", 1)

	save := func(content, expectedHash string) (specs.SpecWriteResult, error) {
		return svc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{Path: created.Path, Content: content, ExpectedHash: expectedHash, Summary: "status"}, secret)
	}
	_, err = save(building, "deadbeef")
	requireCode(t, err, "SPEC_STALE")
	_, err = save(strings.Replace(file.Raw, "id: F-1", "id: F-99", 1), file.Hash)
	requireCode(t, err, "SPEC_ID_IMMUTABLE")
	same, err := save(file.Raw, file.Hash)
	require.NoError(t, err)
	require.Equal(t, 1, same.Version)

	second, err := save(building, file.Hash)
	require.NoError(t, err)
	reverted, err := save(file.Raw, second.Hash)
	require.NoError(t, err)
	require.Equal(t, 3, reverted.Version)
	require.Equal(t, created.Hash, reverted.Hash)

	history, err := svc.GetHistory(ctx, "proj-spec", created.Path)
	require.NoError(t, err)
	require.Len(t, history, 3)
	require.Equal(t, []int{3, 2, 1}, []int{history[0].Version, history[1].Version, history[2].Version})
	require.Equal(t, "status", history[0].Summary)

	old, err := svc.GetVersion(ctx, "proj-spec", created.Path, 2)
	require.NoError(t, err)
	require.Equal(t, building, old.Raw)
	_, err = svc.GetVersion(ctx, "proj-spec", created.Path, 9)
	requireCode(t, err, "SPEC_VERSION_NOT_FOUND")

	diff, err := svc.GetDiff(ctx, "proj-spec", created.Path, 1, 2)
	require.NoError(t, err)
	require.Contains(t, diff.Patch, "-status: planned")
	require.Contains(t, diff.Patch, "+status: building")

	tree, err := svc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, tree.Features, 1)
	require.Equal(t, 3, tree.Features[0].Version)
	require.Equal(t, created.Hash, tree.Features[0].FileHash)
}

func TestSpecIDsAndPathsAreNotReused(t *testing.T) {
	ctx := context.Background()
	_, svc, _ := newSpecProject(t)
	createSpec(t, svc, specs.CreateSpecInput{FeatureID: "F-3", Area: "reports", Title: "Reports"})
	require.Equal(t, "F-4", createSpec(t, svc, specs.CreateSpecInput{Area: "reports", Title: "Emails"}).FeatureID)

	for code, input := range map[string]specs.CreateSpecInput{
		"SPEC_ID_EXISTS":  {FeatureID: "F-3", Title: "Again"},
		"SPEC_ID_REUSED":  {FeatureID: "F-2", Title: "Old id"},
		"SPEC_PATH_TAKEN": {Area: "reports", Title: "Reports"},
	} {
		_, err := svc.CreateFeature(ctx, "proj-spec", input, secret)
		requireCode(t, err, code)
	}
	tree, err := svc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, tree.Features, 2)
	require.Equal(t, 4, tree.HighestFeatureID)
}

func TestImportKeepsTextAndIDsAndRunsOnce(t *testing.T) {
	ctx := context.Background()
	st, svc, _ := newSpecProject(t)
	dir := t.TempDir()
	addProject(t, st, "proj-files", dir)
	files := map[string]string{
		"specs/features/devices/bottle.md": "---\r\nid: F-7\ntitle: Bottle\nstatus: shipped\nneeds: [F-2]\n---\n\n## Requirements\n\n- R-4 Pairs   once\n\n\n## Flow\n\nx",
		"specs/features/core/account.md":   "---\nid: F-2\ntitle: Account\nstatus: building\n---\n",
	}
	write := func(name, content string) {
		full := filepath.Join(dir, filepath.FromSlash(name))
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0o755))
		require.NoError(t, os.WriteFile(full, []byte(content), 0o644))
	}
	for name, content := range files {
		write(name, content)
	}
	write("specs/README.md", "not a spec")
	outside := filepath.Join(t.TempDir(), "secret.md")
	require.NoError(t, os.WriteFile(outside, []byte("---\nid: F-5\ntitle: Outside\nstatus: idea\n---\n"), 0o644))
	require.NoError(t, os.Symlink(outside, filepath.Join(dir, "specs/features/core/link.md")))

	tree, err := svc.GetTree(ctx, "proj-files")
	require.NoError(t, err)
	require.Equal(t, 2, tree.ImportableFiles)

	locked := filepath.Join(dir, "specs/features/core/account.md")
	require.NoError(t, os.Chmod(locked, 0))
	if _, err := os.ReadFile(locked); err != nil { // Windows and root can still read it.
		tree, err = svc.GetTree(ctx, "proj-files")
		require.NoError(t, err)
		require.Zero(t, tree.ImportableFiles, "an import that would fail is not offered")
	}
	require.NoError(t, os.Chmod(locked, 0o644))

	require.False(t, svc.HasMovedCrewFeatures(ctx, "proj-files"))
	write("specs/features/core/broken.md", "no frontmatter")
	_, err = svc.ImportSpecs(ctx, "proj-files", specs.ImportSpecsInput{})
	requireCode(t, err, "SPEC_IMPORT_INVALID")
	require.ErrorContains(t, err, "core/broken.md")
	tree, err = svc.GetTree(ctx, "proj-files")
	require.NoError(t, err)
	require.Empty(t, tree.Features)
	require.NoError(t, os.Remove(filepath.Join(dir, "specs/features/core/broken.md")))

	res, err := svc.ImportSpecs(ctx, "proj-files", specs.ImportSpecsInput{})
	require.NoError(t, err)
	require.Equal(t, 2, res.ImportedCount)
	for name, content := range files {
		got, err := svc.GetFile(ctx, "proj-files", name)
		require.NoError(t, err)
		require.Equal(t, content, got.Raw)
	}
	tree, err = svc.GetTree(ctx, "proj-files")
	require.NoError(t, err)
	require.Equal(t, 7, tree.HighestFeatureID)
	require.Zero(t, tree.ImportableFiles)
	for _, f := range tree.Features {
		require.Empty(t, f.RecheckReason)
	}

	_, err = svc.ImportSpecs(ctx, "proj-files", specs.ImportSpecsInput{})
	requireCode(t, err, "SPEC_IMPORT_NOT_EMPTY")
	_, err = svc.ImportSpecs(ctx, "proj-spec", specs.ImportSpecsInput{})
	requireCode(t, err, "SPEC_IMPORT_EMPTY")
}

func TestSessionReadsSpecsOfItsProject(t *testing.T) {
	ctx := context.Background()
	st, svc, _ := newSpecProject(t)
	text := "---\nid: F-1\ntitle: Bottle\nstatus: shipped\n---\n\n## Summary\n\nPairs the bottle.\n\n## Requirements\n\n- R-1 Pairs once\n"
	createSpec(t, svc, specs.CreateSpecInput{Area: "devices", Raw: text})
	sess := seedSpecSession(t, st, "sess-read", "proj-spec", domain.SessionMetadata{}, time.Now().UTC())

	list, err := svc.ListSessionSpecs(ctx, sess.ID, specs.FindInput{})
	require.NoError(t, err)
	require.Equal(t, []specs.SpecOutline{{FeatureID: "F-1", Title: "Bottle", Area: "devices", Status: specs.StatusShipped, Summary: "Pairs the bottle.", Rules: 1}}, list)
	spec, err := svc.GetSessionSpec(ctx, sess.ID, "F-1", specs.ReadInput{Full: true})
	require.NoError(t, err)
	require.Equal(t, text, spec.Content)
	_, err = svc.GetSessionSpec(ctx, sess.ID, "F-9", specs.ReadInput{})
	requireCode(t, err, "SPEC_NOT_FOUND")
}
