// Fork addition (Shell). Imperative attention-shortcut navigation backed by
// the unified Needs you selector.

import type { QueryClient } from "@tanstack/react-query";
import type { useNavigate, useRouter } from "@tanstack/react-router";
import { useUiStore } from "../../stores/ui-store";
import type { WorkspaceSummary } from "../../types/workspace";
import { LOCAL_HOST, sessionUiKey } from "../hosts";
import { sessionNavigateTarget } from "../navigate-to-session";
import { recordManualWorkerOpen } from "../session-management-telemetry";
import { selectNeedsYou, stepNeedsYouItem } from "./needs-you";
import { readCachedCrewJobsByProject, readCachedFailedGatePlans } from "./use-needs-you";

export interface NavigateNeedsYouOptions {
	workspaces: readonly WorkspaceSummary[];
	remoteWorkspaces?: readonly WorkspaceSummary[];
	queryClient: QueryClient;
	router: Pick<ReturnType<typeof useRouter>, "state">;
	routeParams: { hostId?: string; projectId?: string; sessionId?: string };
	navigate: ReturnType<typeof useNavigate>;
	noItemsMessage: string;
}

function readCurrentSearchParam(
	router: Pick<ReturnType<typeof useRouter>, "state">,
	key: "job" | "plan",
): string | undefined {
	const location = router.state.location;
	const search = location.search as Record<string, unknown> | undefined;
	if (typeof search?.[key] === "string" && search[key]) return search[key] as string;
	const searchStr = typeof location.searchStr === "string" ? location.searchStr : "";
	if (!searchStr) return undefined;
	const value = new URLSearchParams(searchStr).get(key);
	return value || undefined;
}

export function navigateNeedsYou(direction: -1 | 1, options: NavigateNeedsYouOptions): boolean {
	if (useUiStore.getState().settingsModal?.scope === "global") return false;
	const allWorkspaces = options.remoteWorkspaces?.length
		? [...options.workspaces, ...options.remoteWorkspaces]
		: options.workspaces;
	const crewJobsByProject = readCachedCrewJobsByProject(options.queryClient, allWorkspaces);
	const failedGatePlans = readCachedFailedGatePlans(options.queryClient);
	const items = selectNeedsYou(allWorkspaces, crewJobsByProject, failedGatePlans);
	const target = stepNeedsYouItem(
		items,
		{
			sessionId: options.routeParams.sessionId,
			hostId: options.routeParams.hostId,
			jobId: readCurrentSearchParam(options.router, "job"),
			planId: readCurrentSearchParam(options.router, "plan"),
		},
		direction,
	);
	if (!target) {
		useUiStore.getState().showGlobalToast(options.noItemsMessage);
		return false;
	}
	if (target.group === "plan_gate" && target.planId) {
		void options.navigate({
			to: "/plans",
			search: { plan: target.planId, step: target.stepId },
		});
		return true;
	}
	if ((target.action === "review_plan" || !target.sessionId) && target.jobId) {
		void options.navigate({
			to: "/projects/$projectId/crew",
			params: { projectId: target.projectId },
			search: { job: target.jobId },
		});
		return true;
	}
	if (target.sessionId) {
		const session = allWorkspaces
			.find((w) => w.id === target.projectId && (w.hostId ?? "") === (target.hostId ?? ""))
			?.sessions.find((s) => s.id === target.sessionId);
		if (session?.kind === "worker") {
			recordManualWorkerOpen(sessionUiKey(target.sessionId, target.hostId));
		}
		void options.navigate(sessionNavigateTarget(target.projectId, target.sessionId, target.hostId ?? LOCAL_HOST));
		return true;
	}
	return false;
}
