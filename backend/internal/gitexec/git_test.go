package gitexec

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestDiffNoIndexReturnsTheDifference(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	hello := filepath.Join(dir, "a.md")
	world := filepath.Join(dir, "b.md")
	require.NoError(t, os.WriteFile(hello, []byte("hello\n"), 0o600))
	require.NoError(t, os.WriteFile(world, []byte("world\n"), 0o600))

	diff, err := DiffNoIndex(ctx, dir, hello, world)
	require.NoError(t, err)
	require.Contains(t, diff, "-hello")
	require.Contains(t, diff, "+world")

	same, err := DiffNoIndex(ctx, dir, hello, hello)
	require.NoError(t, err)
	require.Empty(t, same)
}
