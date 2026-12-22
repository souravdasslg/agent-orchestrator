package daemon

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/browserruntime"
	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
)

func TestTheCrewHearsOfSessionsWhoseAgentEnded(t *testing.T) {
	var stopped []domain.SessionID
	forward := forwardStoppedMembers(func(id domain.SessionID) { stopped = append(stopped, id) })
	for _, e := range []cdc.Event{
		{Type: cdc.EventSessionUpdated, SessionID: "exited", Payload: json.RawMessage(`{"activity":"exited","isTerminated":false}`)},
		{Type: cdc.EventSessionUpdated, SessionID: "terminated", Payload: json.RawMessage(`{"activity":"idle","isTerminated":true}`)},
		{Type: cdc.EventSessionUpdated, SessionID: "working", Payload: json.RawMessage(`{"activity":"active","isTerminated":false}`)},
		{Type: cdc.EventSessionCreated, SessionID: "new", Payload: json.RawMessage(`{"activity":"exited"}`)},
		{Type: cdc.EventSessionUpdated, SessionID: "broken", Payload: json.RawMessage(`{`)},
	} {
		forward(e)
	}
	if want := []domain.SessionID{"exited", "terminated"}; !slices.Equal(stopped, want) {
		t.Fatalf("stopped = %v, want %v", stopped, want)
	}
}

type tuiStop struct{ err error }

func (s tuiStop) StopTUITurn(context.Context, domain.SessionID) error { return s.err }

func TestStoppingACrewTerminalSaysWhetherATurnRan(t *testing.T) {
	broken := errors.New("pane is gone")
	for name, tc := range map[string]struct {
		err     error
		stopped bool
		want    error
	}{
		"stopped":       {nil, true, nil},
		"still ending":  {sessionmanager.ErrTurnStopPending, true, nil},
		"idle":          {sessionmanager.ErrNoActiveTurn, false, nil},
		"cannot be hit": {broken, false, broken},
	} {
		stopped, err := crewTerminals{turns: tuiStop{tc.err}}.StopCrewTerminal(context.Background(), "s")
		if stopped != tc.stopped || !errors.Is(err, tc.want) {
			t.Errorf("%s = %v, %v", name, stopped, err)
		}
	}
}

func TestReadDaemonStdinHandsOffBothTokensAndScrubsMarker(t *testing.T) {
	t.Setenv(browserruntime.RuntimeTokenStdinEnv, "1")
	t.Setenv(crewApprovalSecretStdinEnv, "1")

	browserIn, secret, err := readDaemonStdin(strings.NewReader("browser-tok-123\ncrew-secret-456\n"))
	if err != nil {
		t.Fatalf("readDaemonStdin: %v", err)
	}
	if secret != "crew-secret-456" {
		t.Fatalf("crew secret = %q, want crew-secret-456", secret)
	}
	gotBrowser, err := browserruntime.ReadRuntimeToken(browserIn)
	if err != nil || gotBrowser != "browser-tok-123" {
		t.Fatalf("browser token = %q, err=%v", gotBrowser, err)
	}
	if os.Getenv(crewApprovalSecretStdinEnv) != "" {
		t.Fatalf("%s was not scrubbed from daemon env", crewApprovalSecretStdinEnv)
	}
	for _, entry := range os.Environ() {
		if strings.Contains(entry, "crew-secret-456") {
			t.Fatalf("crew approval secret leaked into os.Environ: %q", entry)
		}
	}
}

func TestReadDaemonStdinLeavesHeadlessDaemonWithoutSecret(t *testing.T) {
	t.Setenv(browserruntime.RuntimeTokenStdinEnv, "")
	t.Setenv(crewApprovalSecretStdinEnv, "")

	_, secret, err := readDaemonStdin(strings.NewReader(""))
	if err != nil {
		t.Fatalf("readDaemonStdin: %v", err)
	}
	if secret != "" {
		t.Fatalf("headless secret = %q, want empty", secret)
	}
}

func TestReadDaemonStdinRejectsMissingCrewSecretWhenSignaled(t *testing.T) {
	t.Setenv(browserruntime.RuntimeTokenStdinEnv, "1")
	t.Setenv(crewApprovalSecretStdinEnv, "1")

	if _, _, err := readDaemonStdin(strings.NewReader("browser-only\n")); err == nil {
		t.Fatal("expected error when crew secret marker set without second line")
	}
}
