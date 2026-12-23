package specrun

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func activity(t *testing.T, kind domain.ActivityKind, status domain.ActivityStatus, detail map[string]any) domain.ConversationActivity {
	t.Helper()
	raw, err := json.Marshal(detail)
	require.NoError(t, err)
	return domain.ConversationActivity{Kind: kind, Status: status, Detail: raw}
}

func TestReadsOfBothAgentsKeepSecretsOut(t *testing.T) {
	root := t.TempDir()
	for _, f := range []string{"lib/a.dart", "lib/b.dart", ".env.local"} {
		require.NoError(t, os.MkdirAll(filepath.Dir(filepath.Join(root, f)), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(root, f), []byte("x"), 0o600))
	}
	claude := func(status domain.ActivityStatus, path, text string) domain.ConversationActivity {
		return activity(t, domain.ActivityKindMCPTool, status, map[string]any{
			"toolKind": "read", "locations": []any{map[string]any{"path": path}},
			"content": []any{map[string]any{"type": "content", "content": map[string]any{"text": text}}},
		})
	}
	code := "```\n1\timport 'x';\n2\t\n3\tclass A {\n4\t\tint n = 0;\n5\t}\n```"

	require.Equal(t, []fileRead{{path: "lib/a.dart"}}, readsOf(claude(domain.ActivityStatusRunning, filepath.Join(root, "lib/a.dart"), ""), root))
	require.Equal(t, []fileRead{{path: "lib/a.dart", lines: []string{"class A {", "  int n = 0;", "}"}}},
		readsOf(claude(domain.ActivityStatusCompleted, filepath.Join(root, "lib/a.dart"), code), root))
	require.Equal(t, []fileRead{{path: "lib/a.dart", failed: true}}, readsOf(claude(domain.ActivityStatusFailed, "lib/a.dart", "no such file"), root))
	require.Equal(t, []fileRead{{path: ".env.local", failed: true}}, readsOf(claude(domain.ActivityStatusCompleted, ".env.local", "TOKEN=1"), root))
	require.Empty(t, readsOf(claude(domain.ActivityStatusCompleted, "/etc/hosts", "x"), root))

	codex := activity(t, domain.ActivityKindCommand, domain.ActivityStatusCompleted, map[string]any{
		"command": "nl -ba lib/a.dart | sed -n '1,80p' && cat lib/b.dart missing.dart", "cwd": root, "output": "     1\tclass A {",
	})
	require.Equal(t, []fileRead{{path: "lib/a.dart", lines: []string{"class A {"}}, {path: "lib/b.dart", lines: []string{"x"}}}, readsOf(codex, root))
	require.Empty(t, readsOf(activity(t, domain.ActivityKindCommand, domain.ActivityStatusCompleted, map[string]any{"command": "rg a lib/a.dart", "cwd": root}), root))
}
