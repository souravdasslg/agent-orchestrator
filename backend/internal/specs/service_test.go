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
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

func initSpecRepo(t *testing.T) (*sqlite.Store, *specs.Service, string) {
	t.Helper()
	ctx := context.Background()
	repoDir := t.TempDir()
	_, err := gitexec.Run(ctx, repoDir, "init", "-b", "main")
	require.NoError(t, err)
	_, err = gitexec.Run(ctx, repoDir, "config", "user.name", "Spec Tester")
	require.NoError(t, err)
	_, err = gitexec.Run(ctx, repoDir, "config", "user.email", "spec@example.com")
	require.NoError(t, err)
	_, err = gitexec.Run(ctx, repoDir, "config", "commit.gpgsign", "false")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(repoDir, "README.md"), []byte("# demo\n"), 0o644))
	_, err = gitexec.CommitPaths(ctx, repoDir, "init", []string{"README.md"})
	require.NoError(t, err)

	st, err := sqlite.Open(t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })

	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "proj-spec",
		Path:         repoDir,
		RegisteredAt: time.Now().UTC().Truncate(time.Second),
	}))

	svc := specs.NewService(st, specs.WithApprovalSecret("spec-secret-123"), specs.WithDebounce(40*time.Millisecond))
	t.Cleanup(svc.Close)
	return st, svc, repoDir
}

func TestSpecServiceCreateEditHistoryDiffDirtyStaleAndDelete(t *testing.T) {
	ctx := context.Background()
	_, svc, repoDir := initSpecRepo(t)

	// App-only secret refusal.
	_, err := svc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:  "reports",
		Title: "CSV export",
	}, "wrong-secret")
	require.Error(t, err)
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_USER_ONLY", apiErr.Code)

	// Create F-1 cleanly and commit to main.
	created, err := svc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:   "reports",
		Title:  "CSV export",
		Status: specs.StatusPlanned,
		Owner:  "pm",
		Why:    "Users need CSV export.",
		Requirements: []specs.Requirement{
			{ID: "R-1", Text: "Any report exports as CSV"},
		},
	}, "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, "F-1", created.FeatureID)
	require.Equal(t, "specs/features/reports/csv-export.md", created.Path)
	require.NotEmpty(t, created.CommitSHA)

	// Verify commit message carries no trailers or member names.
	hist, err := svc.GetHistory(ctx, "proj-spec", created.Path)
	require.NoError(t, err)
	require.Len(t, hist, 1)
	require.Equal(t, 1, hist[0].Version)
	require.True(t, strings.HasPrefix(hist[0].Subject, "spec: F-1 v1,"))

	// Edit with stale hash is refused with SPEC_STALE.
	fileDetail, err := svc.GetFile(ctx, "proj-spec", created.Path)
	require.NoError(t, err)
	require.False(t, fileDetail.Dirty)
	require.Equal(t, "F-1", fileDetail.Doc.ID)

	_, err = svc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         created.Path,
		Content:      strings.Replace(fileDetail.Raw, "planned", "building", 1),
		ExpectedHash: "deadbeef",
	}, "spec-secret-123")
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_STALE", apiErr.Code)

	// Valid edit commits v2 and produces a real git diff.
	updatedContent := strings.Replace(fileDetail.Raw, "planned", "building", 1)
	updated, err := svc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         created.Path,
		Content:      updatedContent,
		ExpectedHash: fileDetail.Hash,
		Summary:      "move to building",
	}, "spec-secret-123")
	require.NoError(t, err)
	require.NotEqual(t, created.CommitSHA, updated.CommitSHA)

	hist, err = svc.GetHistory(ctx, "proj-spec", created.Path)
	require.NoError(t, err)
	require.Len(t, hist, 2)
	require.Equal(t, 2, hist[0].Version)

	diff, err := svc.GetDiff(ctx, "proj-spec", created.Path, created.CommitSHA, updated.CommitSHA)
	require.NoError(t, err)
	require.Contains(t, diff.Patch, "-status: planned")
	require.Contains(t, diff.Patch, "+status: building")

	ver1, err := svc.GetVersion(ctx, "proj-spec", created.Path, created.CommitSHA)
	require.NoError(t, err)
	require.Equal(t, specs.StatusPlanned, ver1.Doc.Status)

	// Uncommitted external edit marks dirty and refuses app edits with SPEC_FILE_DIRTY.
	absPath := filepath.Join(repoDir, filepath.FromSlash(created.Path))
	require.NoError(t, os.WriteFile(absPath, []byte(strings.Replace(updatedContent, "building", "shipped", 1)), 0o644))

	_, err = svc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         created.Path,
		Content:      updatedContent,
		ExpectedHash: updated.Hash,
	}, "spec-secret-123")
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_FILE_DIRTY", apiErr.Code)

	tree, err := svc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Equal(t, 1, tree.DirtyCount)
	require.Len(t, tree.Features, 1)
	require.True(t, tree.Features[0].Dirty)
	require.Equal(t, specs.StatusShipped, tree.Features[0].Status)

	// Deleting the file removes it from the index, while F-1 stays burned so next feature is F-2.
	require.NoError(t, os.Remove(absPath))
	_, err = gitexec.Run(ctx, repoDir, "add", "-A", "--", created.Path)
	require.NoError(t, err)
	_, err = gitexec.Run(ctx, repoDir, "commit", "--no-verify", "-m", "remove F-1")
	require.NoError(t, err)

	tree, err = svc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Empty(t, tree.Features)
	require.Equal(t, 1, tree.HighestFeatureID)

	second, err := svc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:  "reports",
		Title: "PDF export",
	}, "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, "F-2", second.FeatureID)
}

func TestSpecWatcherStartsWithoutSpecsDirAndPicksUpExternalEdit(t *testing.T) {
	ctx := context.Background()
	_, svc, repoDir := initSpecRepo(t)

	// specs/ does not exist yet when subscriber starts the watcher.
	ch, unsub := svc.Subscribe("proj-spec")
	defer unsub()

	// Give watcher goroutine a moment to attach to repoDir.
	time.Sleep(150 * time.Millisecond)

	specRel := "specs/features/accounts/sign-in.md"
	specAbs := filepath.Join(repoDir, filepath.FromSlash(specRel))
	require.NoError(t, os.MkdirAll(filepath.Dir(specAbs), 0o755))
	require.NoError(t, os.WriteFile(specAbs, []byte("---\nid: F-7\ntitle: Sign in\nstatus: shipped\n---\n\n## Why\n\nAuth.\n"), 0o644))

	select {
	case ev := <-ch:
		require.Equal(t, "changed", ev.Kind)
		require.Equal(t, "proj-spec", ev.ProjectID)
	case <-time.After(4 * time.Second):
		t.Fatal("timed out waiting for spec watcher SSE changed event")
	}

	tree, err := svc.GetTree(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, tree.Features, 1)
	require.Equal(t, "F-7", tree.Features[0].FeatureID)
}

func TestSpecUpdateImmutableIDNoopAndSymlinkConfinement(t *testing.T) {
	ctx := context.Background()
	_, svc, repoDir := initSpecRepo(t)

	created, err := svc.CreateFeature(ctx, "proj-spec", specs.CreateSpecInput{
		Area:      "reports",
		Slug:      "csv",
		FeatureID: "F-1",
		Title:     "CSV",
		Status:    specs.StatusIdea,
		Why:       "Export.",
	}, "spec-secret-123")
	require.NoError(t, err)

	file, err := svc.GetFile(ctx, "proj-spec", created.Path)
	require.NoError(t, err)

	// Changing frontmatter id in UpdateFeature must fail with SPEC_ID_IMMUTABLE.
	_, err = svc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         created.Path,
		Content:      strings.Replace(file.Raw, "id: F-1", "id: F-99", 1),
		ExpectedHash: file.Hash,
	}, "spec-secret-123")
	var apiErr *apierr.Error
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, "SPEC_ID_IMMUTABLE", apiErr.Code)

	// No-op UpdateFeature short-circuits cleanly without creating a new commit.
	noopRes, err := svc.UpdateFeature(ctx, "proj-spec", specs.UpdateSpecInput{
		Path:         created.Path,
		Content:      file.Raw,
		ExpectedHash: file.Hash,
	}, "spec-secret-123")
	require.NoError(t, err)
	require.Equal(t, created.CommitSHA, noopRes.CommitSHA)

	// Symlinked area directory pointing inside repoDir must be rejected.
	escapeDir := filepath.Join(repoDir, "escape-target")
	require.NoError(t, os.MkdirAll(escapeDir, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(escapeDir, "evil.md"), []byte("---\nid: F-5\ntitle: Evil\nstatus: idea\n---\n"), 0o644))
	require.NoError(t, os.Symlink(escapeDir, filepath.Join(repoDir, "specs", "features", "linked")))

	_, err = svc.GetFile(ctx, "proj-spec", "specs/features/linked/evil.md")
	require.ErrorAs(t, err, &apiErr)
	require.Equal(t, string(specs.ErrPathInvalid), apiErr.Code)
}
