// Fork addition (Crew). Read-only posture for Claude Code crew readers
// (Captain, PM, Reviewer): hard-denies file-editing and git-mutating tools
// while allowing read tools, `ao crew ...` room/record commands, read-only git
// inspection, and MCP tools (unlike the native PR reviewer policy which blocks
// everything except `ao review submit`).
package claudeacp

import (
	"strings"

	acpsdk "github.com/coder/acp-go-sdk"

	acpdriver "github.com/aoagents/agent-orchestrator/backend/internal/adapters/chatdriver/acp"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

var crewReadOnlyAllowedTools = []string{
	"Read",
	"Glob",
	"Grep",
	"LS",
	"WebFetch",
	"WebSearch",
	"Bash(ao crew *)",
	"Bash(git status*)",
	"Bash(git rev-parse*)",
}

var crewReadOnlyDisallowedTools = []string{
	"Edit",
	"Write",
	"MultiEdit",
	"NotebookEdit",
	"Bash(git commit*)",
	"Bash(git push*)",
	"Bash(git checkout*)",
	"Bash(git switch*)",
	"Bash(git reset*)",
	"Bash(git merge*)",
	"Bash(git rebase*)",
	"Bash(git add*)",
	"Bash(gh pr merge*)",
}

func applyCrewReadOnlyOptions(options map[string]any) {
	options["allowedTools"] = crewReadOnlyAllowedTools
	options["disallowedTools"] = crewReadOnlyDisallowedTools
}

func crewReadOnlySession() acpdriver.ReadOnlySession {
	return acpdriver.ReadOnlySession{
		Mode:             "default",
		PermissionPolicy: crewReadOnlyPermissionPolicy,
	}
}

// CrewReadOnlyCommandAllowed reports whether a Bash command is permitted for a
// read-only crew member (`ao crew ...` or read-only git inspection without
// shell redirection/chaining into mutating commands).
func CrewReadOnlyCommandAllowed(command string) bool {
	cmd := strings.TrimSpace(command)
	if cmd == "" {
		return false
	}
	// Reject shell chaining, newlines, redirection, backgrounding, or
	// substitution that could hide a write after an allowed prefix.
	for _, forbidden := range []string{">", "<", ";", "&", "|", "`", "$(", "\n", "\r"} {
		if strings.Contains(cmd, forbidden) {
			return false
		}
	}
	// Block git output flags that write arbitrary files (e.g. git diff --output=...).
	for _, field := range strings.Fields(cmd) {
		if field == "--output" || strings.HasPrefix(field, "--output=") || strings.HasPrefix(field, "--ext-diff") {
			return false
		}
	}
	allowedPrefixes := []string{
		"ao crew ",
		"git status",
		"git diff",
		"git log",
		"git show",
		"git rev-parse",
		"git --no-optional-locks status",
		"git --no-optional-locks diff",
		"git --no-optional-locks log",
		"git --no-optional-locks show",
	}
	for _, prefix := range allowedPrefixes {
		if cmd == strings.TrimSpace(prefix) || strings.HasPrefix(cmd, prefix) {
			return true
		}
	}
	return false
}

func crewReadOnlyPermissionPolicy(_ ports.PermissionMode, params acpsdk.RequestPermissionRequest) (acpsdk.PermissionOptionId, bool) {
	if params.ToolCall.Kind != nil {
		switch *params.ToolCall.Kind {
		case acpsdk.ToolKindRead, acpsdk.ToolKindSearch, acpsdk.ToolKindFetch:
			if id, ok := permissionOption(params.Options, acpsdk.PermissionOptionKindAllowOnce); ok {
				return id, true
			}
		case acpsdk.ToolKindExecute:
			input, _ := params.ToolCall.RawInput.(map[string]any)
			if command, _ := input["command"].(string); CrewReadOnlyCommandAllowed(command) {
				if id, ok := permissionOption(params.Options, acpsdk.PermissionOptionKindAllowOnce); ok {
					return id, true
				}
			}
		}
	}
	return rejectPermission(params.Options)
}

func rejectPermission(options []acpsdk.PermissionOption) (acpsdk.PermissionOptionId, bool) {
	for _, kind := range []acpsdk.PermissionOptionKind{acpsdk.PermissionOptionKindRejectOnce, acpsdk.PermissionOptionKindRejectAlways} {
		if id, ok := permissionOption(options, kind); ok {
			return id, true
		}
	}
	return acpdriver.CancelPermission, true
}
