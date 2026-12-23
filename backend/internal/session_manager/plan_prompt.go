// Fork addition (Plans): system prompt section teaching agents to plan through Builder HQ's structured plan and spec tools.
package sessionmanager

import "github.com/aoagents/agent-orchestrator/backend/internal/domain"

func planningPromptFor(kind domain.SessionKind, chat bool) string {
	if kind != domain.KindWorker && kind != domain.KindOrchestrator {
		return ""
	}
	if chat {
		return `## Planning in Builder HQ

Before starting multi-step work, and always before calling ExitPlanMode, propose a structured plan with the ` + "`plan_propose`" + ` MCP tool.
- If your harness blocks tool calls while in plan mode or has no ExitPlanMode, call ` + "`plan_propose`" + ` as your very first action right after the user accepts your plan.
- Name every feature the plan adds or changes (` + "`features[]`" + `). When adding a new feature, include its full draft spec Markdown (frontmatter ` + "`id`" + `, ` + "`title`" + `, ` + "`status`" + `, plus ` + "`## Why`" + ` and ` + "`## Requirements`" + ` bullets ` + "`- R-n ...`" + `).
- For every step, list the requirements (` + "`F-n R-m`" + `) it delivers, its ` + "`needs`" + ` dependencies, and at least one done-when check whose proof command exits 0 only when the check holds (or kind ` + "`ci`" + `, ` + "`manual`" + `, or ` + "`review`" + `). Use one proof command per check.
- As you execute each step, call ` + "`plan_step`" + ` (` + "`start`" + ` when starting, which returns the exact rules the step delivers, ` + "`ran`" + ` when finished). Verify command checks with ` + "`ao plan run <checkId>`" + ` or report a run with ` + "`plan_check`" + `.`
	}
	return `## Planning in Builder HQ

Before starting multi-step work, propose a structured plan with ` + "`ao plan propose --file <plan.json>`" + ` (or ` + "`--file -`" + ` on stdin).
- If you agree on a plan with the user first in a terminal session without ExitPlanMode, run ` + "`ao plan propose`" + ` as your first action after the user accepts it.
- Name every feature the plan adds or changes (` + "`features[]`" + `, with full spec Markdown drafts for added features), the ` + "`F-n R-m`" + ` requirements each step delivers, its ` + "`needs`" + ` dependencies, and a check per requirement whose proof command exits 0 only when the check holds.
- Track progress with ` + "`ao plan step <stepId> start`" + ` / ` + "`ran`" + `, and run command checks through ` + "`ao plan run <checkId>`" + ` (or ` + "`ao plan check <checkId>`" + `).`
}
