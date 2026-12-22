//go:build !windows

package e2e

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestFakeBlockingACP works on every prompt until AO cancels it.
func TestFakeBlockingACP(t *testing.T) {
	if os.Getenv("AO_E2E_FAKE_BLOCKING_ACP") != "1" {
		return
	}
	background := false
	var promptID json.RawMessage
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(nil, 4<<20)
	for scanner.Scan() {
		var frame struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params struct {
				Cwd string `json:"cwd"`
			} `json:"params"`
		}
		if json.Unmarshal(scanner.Bytes(), &frame) != nil {
			continue
		}
		reply := func(id json.RawMessage, result string) {
			_, _ = fmt.Fprintf(os.Stdout, `{"jsonrpc":"2.0","id":%s,"result":%s}`+"\n", id, result)
		}
		switch frame.Method {
		case "initialize":
			reply(frame.ID, `{"protocolVersion":1,"agentCapabilities":{"sessionCapabilities":{"resume":{}}},"authMethods":[]}`)
		case "session/new", "session/load", "session/resume":
			cwd := filepath.ToSlash(frame.Params.Cwd)
			background = strings.Contains(cwd, "/background-tasks/") || strings.HasSuffix(cwd, "/model-discovery")
			reply(frame.ID, fmt.Sprintf(`{"sessionId":"fake-%d"}`, os.Getpid()))
		case "session/prompt":
			if background {
				reply(frame.ID, `{"stopReason":"end_turn"}`)
				continue
			}
			promptID = append(promptID[:0], frame.ID...)
			f, err := os.OpenFile(os.Getenv("AO_E2E_ACP_CALLS"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
			if err != nil {
				os.Exit(2)
			}
			_, _ = f.Write(append(scanner.Bytes(), '\n'))
			_ = f.Close()
		case "session/cancel":
			if len(promptID) > 0 {
				reply(promptID, `{"stopReason":"cancelled"}`)
				promptID = nil
			}
		default:
			if len(frame.ID) > 0 {
				reply(frame.ID, `{}`)
			}
		}
	}
	os.Exit(0)
}

func TestCrewPauseHoldsAcrossDaemonSIGKILLUntilResume(t *testing.T) {
	binDir := t.TempDir()
	testBinary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for name, script := range map[string]string{
		"claude":     "#!/bin/sh\ncase \"$1\" in\n  auth) printf '%s\\n' '{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"apiProvider\":\"firstParty\"}' ;;\n  --version) printf '2.1.12 (Claude Code)\\n' ;;\n  *) exit 2 ;;\nesac\n",
		"claude-acp": "#!/bin/sh\nexec \"$AO_E2E_TEST_BINARY\" -test.run='^TestFakeBlockingACP$'\n",
	} {
		if err := os.WriteFile(filepath.Join(binDir, name), []byte(script), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	callsPath := filepath.Join(t.TempDir(), "prompts.log")
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("AO_CLAUDE_ACP_COMMAND", filepath.Join(binDir, "claude-acp"))
	t.Setenv("CLAUDE_MODEL_CONFIG", `{"availableModels":["fixture-model"]}`)
	t.Setenv("CLAUDE_CONFIG_DIR", t.TempDir())
	for _, name := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"} {
		t.Setenv(name, "")
	}
	t.Setenv("AO_E2E_TEST_BINARY", testBinary)
	t.Setenv("AO_E2E_FAKE_BLOCKING_ACP", "1")
	t.Setenv("AO_E2E_ACP_CALLS", callsPath)
	t.Setenv("AO_SESSION_ID", "")
	prompts := func() string {
		data, err := os.ReadFile(callsPath)
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		return string(data)
	}

	dataDir := t.TempDir()
	d := startDaemon(t, dataDir)
	project := seedProject(t, d, "crew-pause")
	d.mustCall("PUT", "/projects/"+project+"/config", http.StatusOK, map[string]any{
		"config": map[string]any{"worker": map[string]any{"agent": "claude-code"}},
	}, nil)
	var job struct {
		ID       string `json:"id"`
		PausedAt string `json:"pausedAt"`
		Seats    []struct {
			MemberID  string `json:"memberId"`
			SessionID string `json:"sessionId"`
		} `json:"seats"`
	}
	jobs := "/projects/" + project + "/crew/jobs"
	d.mustCall("POST", jobs, http.StatusCreated, map[string]any{"text": "Build a page"}, &job)
	pm := ""
	for _, seat := range job.Seats {
		if seat.MemberID == "pm" {
			pm = seat.SessionID
		}
	}
	if pm == "" {
		t.Fatalf("the job has no PM session: %+v", job)
	}
	running := func(s snapshot) bool { _, ok := runningTurn(s); return ok }
	d.awaitConversation(pm, 30*time.Second, "the PM to work", running)
	d.mustCall("POST", jobs+"/"+job.ID+"/room", http.StatusCreated, map[string]any{"text": "@PM held-message", "mentions": []string{"pm"}}, nil)

	d.mustCall("POST", jobs+"/"+job.ID+"/pause", http.StatusOK, map[string]any{}, &job)
	if job.PausedAt == "" {
		t.Fatal("the job did not pause")
	}
	waiting := func(s snapshot) bool {
		queued := false
		for _, turn := range s.Turns {
			if turn.State == "running" {
				return false
			}
			queued = queued || turn.State == "queued"
		}
		return queued
	}
	d.awaitConversation(pm, 15*time.Second, "the PM to stop and keep its message", waiting)
	d.kill()

	restarted := startDaemon(t, dataDir)
	restarted.awaitLiveController(pm, 30*time.Second)
	time.Sleep(2 * time.Second)
	hasHeldDispatch := func() bool {
		seen := prompts()
		return strings.Contains(seen, "held-message") || strings.Contains(seen, "ao crew room --after 1")
	}
	if after := restarted.conversation(pm); !waiting(after) || hasHeldDispatch() {
		t.Fatalf("the paused PM did not stay paused after a restart:\n%s", describe(after))
	}
	restarted.mustCall("POST", jobs+"/"+job.ID+"/resume", http.StatusOK, map[string]any{}, nil)
	restarted.awaitConversation(pm, 15*time.Second, "the PM to get its message", func(s snapshot) bool {
		return running(s) && hasHeldDispatch()
	})
	var roomAfter struct {
		Messages []struct {
			Sequence int64  `json:"sequence"`
			Text     string `json:"text"`
		} `json:"messages"`
	}
	restarted.mustCall("GET", jobs+"/"+job.ID+"/room?after=1", http.StatusOK, nil, &roomAfter)
	foundHeld := false
	for _, m := range roomAfter.Messages {
		if strings.Contains(m.Text, "held-message") {
			foundHeld = true
		}
	}
	if !foundHeld {
		t.Fatalf("room?after=1 did not return held-message: %+v", roomAfter.Messages)
	}
}
