// Fork addition (Plans). TanStack Query hooks backed by PlansClient + a single
// module-level ref-counted SSE subscription (250ms coalescing, cancelRefetch: false,
// AbortSignal forwarding, and fallback polling only while the stream is down & visible).

import { useEffect, useMemo } from "react";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { crewJobPlanDetail } from "../lib/crew/crew-jobs";
import { type PlansClient, usePlansClient } from "../lib/plans/plans-client";
import { plansEnabled } from "../lib/plans/plans-flag";
import { planDetailKey, planIdFor, PLANS_QUERY_ROOT, plansListKey } from "../lib/plans/plans-keys";
import type { PlanDetail, PlanSourceScope, PlanSummary } from "../lib/plans/plans-types";
import type { CrewJob, CrewMember } from "../types/crew";

export { planDetailKey, PLANS_QUERY_ROOT, plansListKey } from "../lib/plans/plans-keys";

const STREAM_DOWN_POLL_MS = 60_000;
const INVALIDATE_COALESCE_MS = 250;

interface SharedPlanSubscription {
	listCount: number;
	allCount: number;
	detailCounts: Map<string, number>;
	activeScope: PlanSourceScope | null;
	unsub: (() => void) | null;
	timer: ReturnType<typeof setTimeout> | null;
	broad: boolean;
	pendingIds: Set<string>;
}

const subscriptions = new WeakMap<QueryClient, WeakMap<PlansClient, SharedPlanSubscription>>();

function getSubEntry(queryClient: QueryClient, client: PlansClient): SharedPlanSubscription {
	let byClient = subscriptions.get(queryClient);
	if (!byClient) {
		byClient = new WeakMap();
		subscriptions.set(queryClient, byClient);
	}
	let entry = byClient.get(client);
	if (!entry) {
		entry = {
			listCount: 0,
			allCount: 0,
			detailCounts: new Map(),
			activeScope: null,
			unsub: null,
			timer: null,
			broad: false,
			pendingIds: new Set(),
		};
		byClient.set(client, entry);
	}
	return entry;
}

function acquireSharedSubscription(
	queryClient: QueryClient,
	client: PlansClient,
	source: PlanSourceScope,
	targetPlanId?: string,
): () => void {
	const entry = getSubEntry(queryClient, client);

	const flush = () => {
		entry.timer = null;
		const isBroad = entry.broad;
		const ids = Array.from(entry.pendingIds);
		entry.broad = false;
		entry.pendingIds.clear();

		if (entry.listCount === 0) {
			// Only detail views (e.g. session Plan tab or hover card) are mounted.
			if (isBroad) {
				for (const id of entry.detailCounts.keys()) {
					void queryClient.invalidateQueries({ queryKey: planDetailKey(id) }, { cancelRefetch: false });
				}
			} else {
				for (const id of ids) {
					if (entry.detailCounts.has(id)) {
						void queryClient.invalidateQueries({ queryKey: planDetailKey(id) }, { cancelRefetch: false });
					}
				}
			}
			return;
		}

		if (isBroad) {
			void queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT }, { cancelRefetch: false });
			return;
		}
		void queryClient.invalidateQueries({ queryKey: [...PLANS_QUERY_ROOT, "list"] }, { cancelRefetch: false });
		for (const id of ids) {
			void queryClient.invalidateQueries({ queryKey: planDetailKey(id) }, { cancelRefetch: false });
		}
	};

	const syncScope = () => {
		const total = entry.listCount + entry.detailCounts.size;
		if (total === 0) {
			if (entry.timer) {
				clearTimeout(entry.timer);
				entry.timer = null;
			}
			entry.broad = false;
			entry.pendingIds.clear();
			entry.unsub?.();
			entry.unsub = null;
			entry.activeScope = null;
			return;
		}
		const wanted: PlanSourceScope = entry.allCount > 0 ? "all" : "ao";
		if (entry.unsub && entry.activeScope === wanted) return;
		entry.unsub?.();
		entry.activeScope = wanted;
		entry.unsub = client.subscribe(
			(ev) => {
				if (entry.listCount === 0 && ev.planId && !entry.detailCounts.has(ev.planId)) {
					return;
				}
				if (!ev.planId) {
					entry.broad = true;
				} else {
					entry.pendingIds.add(ev.planId);
				}
				if (!entry.timer) {
					entry.timer = setTimeout(flush, INVALIDATE_COALESCE_MS);
				}
			},
			{ source: wanted },
		);
	};

	if (targetPlanId) {
		entry.detailCounts.set(targetPlanId, (entry.detailCounts.get(targetPlanId) ?? 0) + 1);
	} else {
		entry.listCount += 1;
	}
	if (source === "all") entry.allCount += 1;
	syncScope();

	return () => {
		if (targetPlanId) {
			const next = (entry.detailCounts.get(targetPlanId) ?? 1) - 1;
			if (next <= 0) entry.detailCounts.delete(targetPlanId);
			else entry.detailCounts.set(targetPlanId, next);
		} else {
			entry.listCount = Math.max(0, entry.listCount - 1);
		}
		if (source === "all") entry.allCount = Math.max(0, entry.allCount - 1);
		syncScope();
	};
}

function usePlansLiveSubscription(
	enabled: boolean,
	source: PlanSourceScope,
	targetPlanId?: string,
): void {
	const client = usePlansClient();
	const queryClient = useQueryClient();

	useEffect(() => {
		if (!enabled) return;
		return acquireSharedSubscription(queryClient, client, source, targetPlanId);
	}, [client, queryClient, enabled, source, targetPlanId]);
}

function pollWhenStreamDown(client: PlansClient): number | false {
	if (typeof document !== "undefined" && document.visibilityState === "hidden") {
		return false;
	}
	if (client.isStreamConnected?.()) {
		return false;
	}
	return STREAM_DOWN_POLL_MS;
}

export function usePlans(
	projectId: string | undefined,
	opts: { older?: boolean; enabled: boolean; source?: PlanSourceScope },
) {
	const client = usePlansClient();
	const older = Boolean(opts.older);
	const source: PlanSourceScope = opts.source ?? "ao";
	const enabled = opts.enabled;

	usePlansLiveSubscription(enabled, source);

	return useQuery<PlanSummary[]>({
		queryKey: plansListKey(projectId, older, source),
		queryFn: ({ signal }) => client.list({ projectId, older, source, signal }),
		enabled,
		refetchInterval: () => pollWhenStreamDown(client),
		staleTime: 10_000,
	});
}

export function usePlan(
	planId: string | undefined,
	opts: { enabled: boolean; source?: PlanSourceScope },
) {
	const client = usePlansClient();
	const source: PlanSourceScope = opts.source ?? "ao";
	const enabled = Boolean(planId) && opts.enabled;

	usePlansLiveSubscription(enabled, source, planId);

	return useQuery<PlanDetail>({
		queryKey: planDetailKey(planId ?? ""),
		queryFn: ({ signal }) => client.get(planId ?? "", { signal }),
		enabled,
		refetchInterval: () => pollWhenStreamDown(client),
		staleTime: 10_000,
	});
}

/** A crew job's plan: the Plans record, or one built from the job until that exists. */
export function useCrewJobPlan(job: CrewJob, crew: readonly CrewMember[], projectName: string, enabled = true): PlanDetail | undefined {
	const recorded = usePlan(planIdFor("crew", job.id), { enabled: enabled && plansEnabled(), source: "ao" }).data;
	return useMemo(
		() => recorded ?? (enabled && job.plan ? crewJobPlanDetail(job, crew, projectName) : undefined),
		[crew, enabled, job, projectName, recorded],
	);
}
