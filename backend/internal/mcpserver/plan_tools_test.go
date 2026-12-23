package mcpserver

import (
	"net/http"
	"net/url"
	"testing"
)

func TestPlanToolsAreUngatedOwnSessionTools(t *testing.T) {
	want := map[string]bool{
		"plan_propose": false,
		"plan_step":    false,
		"plan_check":   false,
	}
	for _, tool := range catalog {
		if _, tracked := want[tool.name]; !tracked {
			continue
		}
		want[tool.name] = true
		if !tool.ungated || !tool.session {
			t.Errorf("%s must be ungated own-session tool (ungated=%v session=%v)", tool.name, tool.ungated, tool.session)
		}
		if _, ok := toolOutputs[tool.name]; !ok {
			t.Errorf("%s missing from toolOutputs", tool.name)
		}
	}
	for name, seen := range want {
		if !seen {
			t.Errorf("missing tool %s in catalog", name)
		}
	}
}

func TestSpecToolsReachTheFeatureTheyName(t *testing.T) {
	daemon := startFakeDaemon(t, map[string]func() (int, string){
		"GET /api/v1/sessions/ao-1/specs":     func() (int, string) { return http.StatusOK, `{"specs":[]}` },
		"GET /api/v1/sessions/ao-1/specs/F-4": func() (int, string) { return http.StatusOK, `{"featureId":"F-4","version":1,"content":"x"}` },
	})
	for tool, args := range map[string]map[string]any{
		"spec_list": {"files": []any{"lib/a b.dart", "lib/[id].ts"}},
		"spec_show": {"featureId": "F-4", "rules": []any{"R-1", "R-2"}},
	} {
		if text, isErr := callTool(t, tool, args); isErr {
			t.Errorf("%s failed: %s", tool, text)
		}
	}
	if q := daemon.last(t, http.MethodGet, "/api/v1/sessions/ao-1/specs").query; q != (url.Values{"files": {"lib/a b.dart\nlib/[id].ts"}}).Encode() {
		t.Errorf("query = %q", q)
	}
	if q := daemon.last(t, http.MethodGet, "/api/v1/sessions/ao-1/specs/F-4").query; q != (url.Values{"rules": {"R-1\nR-2"}}).Encode() {
		t.Errorf("query = %q", q)
	}
}

func TestPlanToolsCallDaemonRoutesInPlanMode(t *testing.T) {
	daemon := startFakeDaemon(t, map[string]func() (int, string){
		"GET /api/v1/sessions/ao-1/conversation": func() (int, string) {
			return http.StatusOK, `{"settings":{"approvalMode":"plan","planMode":true}}`
		},
		"POST /api/v1/sessions/ao-1/plan": func() (int, string) {
			return http.StatusOK, `{"plan":{"id":"session.ao-1","title":"Add CSV export","state":"proposed","revision":1}}`
		},
		"POST /api/v1/sessions/ao-1/plan/steps/step-1": func() (int, string) {
			return http.StatusOK, `{"plan":{"id":"session.ao-1","title":"Add CSV export","state":"running","revision":1}}`
		},
		"POST /api/v1/sessions/ao-1/plan/checks/chk-1": func() (int, string) {
			return http.StatusOK, `{"check":{"id":"chk-1","stepId":"step-1","state":"pending"}}`
		},
	})

	text, isErr := callTool(t, "plan_propose", map[string]any{
		"title":    "Add CSV export",
		"features": []any{map[string]any{"featureId": "F-12", "relation": "changes"}},
		"steps":    []any{map[string]any{"id": "step-1", "title": "Write exporter"}},
	})
	if isErr {
		t.Fatalf("plan_propose failed in plan mode: %s", text)
	}
	daemon.last(t, http.MethodPost, "/api/v1/sessions/ao-1/plan")

	text, isErr = callTool(t, "plan_step", map[string]any{
		"stepId": "step-1",
		"action": "start",
	})
	if isErr {
		t.Fatalf("plan_step failed: %s", text)
	}
	daemon.last(t, http.MethodPost, "/api/v1/sessions/ao-1/plan/steps/step-1")

	text, isErr = callTool(t, "plan_check", map[string]any{
		"checkId": "chk-1",
		"value":   "1.4 s",
	})
	if isErr {
		t.Fatalf("plan_check failed: %s", text)
	}
	daemon.last(t, http.MethodPost, "/api/v1/sessions/ao-1/plan/checks/chk-1")
}
