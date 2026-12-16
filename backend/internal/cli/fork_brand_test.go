package cli

import (
	"bytes"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/fork"
)

func TestForkBrandOutputs(t *testing.T) {
	if fork.Name != "Builder HQ" {
		t.Fatalf("fork.Name = %q, want %q", fork.Name, "Builder HQ")
	}
	t.Run("root help", func(t *testing.T) {
		var out bytes.Buffer
		cmd := NewRootCommand(Deps{})
		cmd.SetOut(&out)
		cmd.SetErr(&out)
		cmd.SetArgs([]string{"--help"})
		if err := cmd.Execute(); err != nil {
			t.Fatalf("root --help failed: %v", err)
		}
		text := out.String()
		if !strings.Contains(text, fork.Name+" manages the local daemon") {
			t.Fatalf("root --help missing %q:\n%s", fork.Name, text)
		}
	})

	t.Run("serve banner", func(t *testing.T) {
		var out bytes.Buffer
		err := writeServeResult(&out, serveResult{URL: "http://127.0.0.1:1234", PID: 42, DataDir: "/tmp/ao"}, false)
		if err != nil {
			t.Fatalf("writeServeResult failed: %v", err)
		}
		if !strings.Contains(out.String(), fork.Name+" daemon started") {
			t.Fatalf("serve banner missing %q: %s", fork.Name, out.String())
		}
	})

	t.Run("start notices", func(t *testing.T) {
		var out bytes.Buffer
		ctx := &commandContext{}
		ctx.printDeprecationNotice(&out, "app")
		if !strings.Contains(out.String(), "Opened the "+fork.Name+" desktop app") {
			t.Fatalf("start notice missing %q: %s", fork.Name, out.String())
		}
	})

	t.Run("service status", func(t *testing.T) {
		for _, tc := range []struct {
			action string
			want   string
		}{
			{"installed", fork.Name + " service installed"},
			{"uninstalled", fork.Name + " service uninstalled"},
			{"status", fork.Name + " service (launchd"},
		} {
			var out bytes.Buffer
			err := writeServiceStatus(&out, serviceStatus{Manager: "launchd", Name: "dev.agent-orchestrator.serve"}, false, tc.action)
			if err != nil {
				t.Fatalf("writeServiceStatus(%s) failed: %v", tc.action, err)
			}
			if !strings.Contains(out.String(), tc.want) {
				t.Fatalf("service output (%s) missing %q: %s", tc.action, tc.want, out.String())
			}
		}
	})
}
