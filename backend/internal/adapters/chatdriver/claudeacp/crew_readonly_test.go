// Fork addition (Crew): unit tests for Claude Code crew read-only posture.
package claudeacp

import (
	"slices"
	"testing"

	acpsdk "github.com/coder/acp-go-sdk"

	acpdriver "github.com/aoagents/agent-orchestrator/backend/internal/adapters/chatdriver/acp"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

func TestCrewReadOnlyOptionsAndPolicy(t *testing.T) {
	meta := claudeSessionMeta(acpdriver.LaunchConfig{
		ReadOnly: true,
		Env:      map[string]string{"AO_CREW_READONLY": "1"},
	})
	cc := meta["claudeCode"].(map[string]any)
	opts := cc["options"].(map[string]any)
	allowed := opts["allowedTools"].([]string)
	disallowed := opts["disallowedTools"].([]string)

	if !slices.Contains(allowed, "Bash(ao crew *)") {
		t.Fatalf("crew allowedTools missing ao crew: %v", allowed)
	}
	for _, mustOmit := range []string{"mcp__*", "Bash(git branch*)", "Bash(git diff*)", "Bash(git log*)", "Bash(git show*)"} {
		if slices.Contains(allowed, mustOmit) {
			t.Fatalf("crew allowedTools must not auto-approve %q: %v", mustOmit, allowed)
		}
	}
	for _, mustDeny := range []string{"Edit", "Write", "NotebookEdit", "Bash(git commit*)", "Bash(gh pr merge*)"} {
		if !slices.Contains(disallowed, mustDeny) {
			t.Fatalf("crew disallowedTools missing %q: %v", mustDeny, disallowed)
		}
	}

	// Command allowlist permits `ao crew` and read-only git, denies writes & shell chains.
	for _, okCmd := range []string{
		`ao crew say "hello"`,
		`ao crew decide --title "Use SQLite"`,
		`git diff main..HEAD`,
		`git --no-optional-locks status`,
	} {
		if !CrewReadOnlyCommandAllowed(okCmd) {
			t.Errorf("CrewReadOnlyCommandAllowed(%q) = false, want true", okCmd)
		}
	}
	for _, badCmd := range []string{
		`git commit -m "sneaky"`,
		`ao crew say "hi" && rm -rf /`,
		`git status > /tmp/out`,
		`echo x > file.go`,
		"git status\ngit commit -am x",
		`git status & touch pwned`,
		`git diff --output=/tmp/pwned`,
		`git diff <(cat /etc/passwd)`,
	} {
		if CrewReadOnlyCommandAllowed(badCmd) {
			t.Errorf("CrewReadOnlyCommandAllowed(%q) = true, want false", badCmd)
		}
	}

	// Policy allows ao crew execute and rejects edit/write execute.
	execKind := acpsdk.ToolKindExecute
	editKind := acpsdk.ToolKindEdit
	options := []acpsdk.PermissionOption{
		{OptionId: "allow", Kind: acpsdk.PermissionOptionKindAllowOnce},
		{OptionId: "reject", Kind: acpsdk.PermissionOptionKindRejectOnce},
	}
	sess := claudeReadOnlySession(acpdriver.LaunchConfig{ReadOnly: true, Env: map[string]string{"AO_CREW_READONLY": "1"}})
	if id, handled := sess.PermissionPolicy(ports.PermissionModeDefault, acpsdk.RequestPermissionRequest{
		ToolCall: acpsdk.ToolCallUpdate{Kind: &execKind, RawInput: map[string]any{"command": `ao crew say "ok"`}},
		Options:  options,
	}); !handled || id != "allow" {
		t.Fatalf("ao crew say = (%q, %v), want allow", id, handled)
	}
	if id, handled := sess.PermissionPolicy(ports.PermissionModeDefault, acpsdk.RequestPermissionRequest{
		ToolCall: acpsdk.ToolCallUpdate{Kind: &editKind},
		Options:  options,
	}); !handled || id != "reject" {
		t.Fatalf("edit tool = (%q, %v), want reject", id, handled)
	}
}
