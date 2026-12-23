// Fork addition (Specs). Read-only posture for Claude Code sessions that write specs from the code: they read and
// search files and call the spec tools, and nothing else. They have no shell, no subagents and no way to ask.
package claudeacp

import (
	acpsdk "github.com/coder/acp-go-sdk"

	acpdriver "github.com/aoagents/agent-orchestrator/backend/internal/adapters/chatdriver/acp"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

var specWriterAllowedTools = []string{
	"Read", "Glob", "Grep", "LS", "ToolSearch",
	"mcp__ao__spec_outline", "mcp__ao__spec_write", "mcp__ao__spec_list", "mcp__ao__spec_show",
}

var specWriterDisallowedTools = []string{
	"Edit", "Write", "MultiEdit", "NotebookEdit", "Bash", "BashOutput", "KillShell",
	"Task", "Agent", "Skill", "advisor", "SlashCommand", "WebFetch", "WebSearch",
	"AskUserQuestion", "EnterPlanMode", "ExitPlanMode", "TodoWrite", "TaskCreate", "TaskUpdate",
	"mcp__ao__html_preview", "mcp__ao__html_render", "mcp__ao__media_post",
}

func isSpecWriter(cfg acpdriver.LaunchConfig) bool {
	return cfg.ReadOnly && cfg.Env["AO_SPEC_WRITER"] == "1"
}

func applySpecWriterOptions(options map[string]any) {
	options["allowedTools"] = specWriterAllowedTools
	options["disallowedTools"] = specWriterDisallowedTools
}

func specWriterSession() acpdriver.ReadOnlySession {
	return acpdriver.ReadOnlySession{Mode: "default", PermissionPolicy: specWriterPermissionPolicy}
}

func specWriterPermissionPolicy(_ ports.PermissionMode, params acpsdk.RequestPermissionRequest) (acpsdk.PermissionOptionId, bool) {
	if kind := params.ToolCall.Kind; kind != nil && (*kind == acpsdk.ToolKindRead || *kind == acpsdk.ToolKindSearch) {
		if id, ok := permissionOption(params.Options, acpsdk.PermissionOptionKindAllowOnce); ok {
			return id, true
		}
	}
	for _, kind := range []acpsdk.PermissionOptionKind{acpsdk.PermissionOptionKindRejectOnce, acpsdk.PermissionOptionKindRejectAlways} {
		if id, ok := permissionOption(params.Options, kind); ok {
			return id, true
		}
	}
	return acpdriver.CancelPermission, true
}
