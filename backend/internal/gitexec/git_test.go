package gitexec

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func initTempGitRepo(t *testing.T) string {
	t.Helper()
	ctx := context.Background()
	dir := t.TempDir()
	_, err := Run(ctx, dir, "init", "-b", "main")
	require.NoError(t, err)
	_, err = Run(ctx, dir, "config", "user.name", "Test User")
	require.NoError(t, err)
	_, err = Run(ctx, dir, "config", "user.email", "test@example.com")
	require.NoError(t, err)
	_, err = Run(ctx, dir, "config", "commit.gpgsign", "false")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(dir, "README.md"), []byte("hello\n"), 0o644))
	_, err = CommitPaths(ctx, dir, "init", []string{"README.md"})
	require.NoError(t, err)
	return dir
}

func TestGitExecLogShowDiffCommitAndStatus(t *testing.T) {
	ctx := context.Background()
	repo := initTempGitRepo(t)

	branch, err := CurrentBranch(ctx, repo)
	require.NoError(t, err)
	require.Equal(t, "main", branch)

	specRel := "specs/features/reports/csv-export.md"
	specAbs := filepath.Join(repo, filepath.FromSlash(specRel))
	require.NoError(t, os.MkdirAll(filepath.Dir(specAbs), 0o755))
	require.NoError(t, os.WriteFile(specAbs, []byte("v1\n"), 0o644))

	dirty, err := StatusPorcelainPaths(ctx, repo, "specs")
	require.NoError(t, err)
	require.Contains(t, dirty, specRel)

	sha1, err := CommitPaths(ctx, repo, "spec: F-12 v1, initial", []string{specRel})
	require.NoError(t, err)
	require.NotEmpty(t, sha1)

	dirty, err = StatusPorcelainPaths(ctx, repo, "specs")
	require.NoError(t, err)
	require.Empty(t, dirty)

	require.NoError(t, os.WriteFile(specAbs, []byte("v2\n"), 0o644))
	sha2, err := CommitPaths(ctx, repo, "spec: F-12 v2, update", []string{specRel})
	require.NoError(t, err)

	commits, err := LogFile(ctx, repo, specRel, 10)
	require.NoError(t, err)
	require.Len(t, commits, 2)
	require.Equal(t, sha2, commits[0].SHA)
	require.Equal(t, sha1, commits[1].SHA)

	v1, err := ShowFile(ctx, repo, sha1, specRel)
	require.NoError(t, err)
	require.Equal(t, "v1\n", v1)

	patch, err := DiffFile(ctx, repo, sha1, sha2, specRel)
	require.NoError(t, err)
	require.True(t, strings.Contains(patch, "-v1") && strings.Contains(patch, "+v2"))

	// DiffNoIndex treats exit code 1 as a valid diff and exit code 0 as empty diff.
	dir := t.TempDir()
	f1 := filepath.Join(dir, "a.md")
	f2 := filepath.Join(dir, "b.md")
	require.NoError(t, os.WriteFile(f1, []byte("hello\n"), 0o600))
	require.NoError(t, os.WriteFile(f2, []byte("world\n"), 0o600))

	noIdxDiff, err := DiffNoIndex(ctx, repo, f1, f2)
	require.NoError(t, err)
	require.Contains(t, noIdxDiff, "-hello")
	require.Contains(t, noIdxDiff, "+world")

	sameDiff, err := DiffNoIndex(ctx, repo, f1, f1)
	require.NoError(t, err)
	require.Empty(t, sameDiff)
}
