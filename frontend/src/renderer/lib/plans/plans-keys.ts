// Fork addition (Plans). Single source of truth for Plans TanStack Query keys and plan IDs.

import type { PlanSourceScope } from "./plans-types";

export const PLANS_QUERY_ROOT = ["plans"] as const;

export function plansListKey(projectId?: string, older = false, source: PlanSourceScope = "ao") {
	return [...PLANS_QUERY_ROOT, "list", projectId ?? "", older ? "older" : "active", source] as const;
}

export function planDetailKey(planId: string) {
	return [...PLANS_QUERY_ROOT, "detail", planId] as const;
}

export type PlanIdKind = "session" | "crew" | "cplan" | "ctasks";

export function planIdFor(kind: PlanIdKind, id: string): string {
	const prefix = `${kind}.`;
	return id.startsWith(prefix) ? id : `${prefix}${id}`;
}
