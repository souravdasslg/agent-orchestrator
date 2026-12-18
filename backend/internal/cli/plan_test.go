package cli

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPlanCLICommandsAndRunProof(t *testing.T) {
	var postedRun map[string]any
	var postedStep map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/sessions/sess-9/plan":
			_, _ = w.Write([]byte(`{"plan":{"id":"session.sess-9","title":"Add CSV export","state":"proposed","revision":1}}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/sessions/sess-9/plan/steps/step-1":
			_ = json.NewDecoder(r.Body).Decode(&postedStep)
			_, _ = w.Write([]byte(`{"plan":{"id":"session.sess-9","title":"Add CSV export","state":"running","revision":1}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/sessions/sess-9/plan/checks/chk-bench":
			_, _ = w.Write([]byte(`{"check":{"id":"chk-bench","planId":"session.sess-9","stepId":"step-1","kind":"command","proof":"printf 'running bench\nao-value: 1.4 s\n'","state":"pending"}}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/sessions/sess-9/plan/checks/chk-bench/runs":
			_ = json.NewDecoder(r.Body).Decode(&postedRun)
			_, _ = w.Write([]byte(`{"check":{"id":"chk-bench","planId":"session.sess-9","stepId":"step-1","kind":"command","state":"checked"}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := setConfigEnv(t)
	writeRunFileFor(t, cfg, srv)
	t.Setenv("AO_SESSION_ID", "sess-9")

	planFile := filepath.Join(t.TempDir(), "plan.json")
	if err := os.WriteFile(planFile, []byte(`{"title":"Add CSV export","features":[],"steps":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	var out bytes.Buffer
	deps := DefaultDeps()
	deps.Out = &out
	deps.Err = &out
	deps.HTTPClient = srv.Client()

	runCLI := func(args ...string) error {
		out.Reset()
		root := NewRootCommand(deps)
		root.SetArgs(args)
		return root.Execute()
	}

	if err := runCLI("plan", "propose", "--file", planFile); err != nil {
		t.Fatalf("plan propose err %v: %s", err, out.String())
	}
	if !strings.Contains(out.String(), "session.sess-9") {
		t.Fatalf("unexpected propose output: %s", out.String())
	}

	if err := runCLI("plan", "step", "step-1", "start", "--note", "working"); err != nil {
		t.Fatalf("plan step err %v: %s", err, out.String())
	}
	if postedStep["action"] != "start" || postedStep["note"] != "working" {
		t.Fatalf("unexpected posted step: %+v", postedStep)
	}

	if err := runCLI("plan", "run", "chk-bench"); err != nil {
		t.Fatalf("plan run err %v: %s", err, out.String())
	}
	if postedRun["exitCode"] != float64(0) || postedRun["value"] != "1.4 s" {
		t.Fatalf("unexpected posted run: %+v", postedRun)
	}
}
