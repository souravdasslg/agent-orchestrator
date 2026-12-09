package daemon

import (
	"os"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/browserruntime"
)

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
