package sessionmanager

import (
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func TestPlanningPromptByKindAndMode(t *testing.T) {
	chatWorker := planningPromptFor(domain.KindWorker, true)
	if !strings.Contains(chatWorker, "plan_propose") || !strings.Contains(chatWorker, "ExitPlanMode") || !strings.Contains(chatWorker, "spec_propose") {
		t.Fatalf("chat worker prompt missing MCP instructions: %s", chatWorker)
	}

	termWorker := planningPromptFor(domain.KindWorker, false)
	if !strings.Contains(termWorker, "ao plan propose") || !strings.Contains(termWorker, "ao spec propose") || !strings.Contains(termWorker, "ao plan run") {
		t.Fatalf("terminal worker prompt missing CLI instructions: %s", termWorker)
	}

	orch := planningPromptFor(domain.KindOrchestrator, true)
	if orch == "" {
		t.Fatal("orchestrator should receive planning prompt")
	}

	if got := planningPromptFor(domain.SessionKind("reviewer"), true); got != "" {
		t.Fatalf("review session should not get planning prompt, got %q", got)
	}
}
