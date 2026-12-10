// Fork addition (Plans). TanStack Query hooks backed by PlansClient + live SSE
// invalidation (one EventSource while any plan view is mounted, 60s safety refetch).

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePlansClient } from "../lib/plans/plans-client";
import { plansEnabled } from "../lib/plans/plans-flag";
import { planDetailKey, PLANS_QUERY_ROOT, plansListKey } from "../lib/plans/plans-keys";
import type { PlanDetail, PlanSourceScope, PlanSummary } from "../lib/plans/plans-types";

export { planDetailKey, PLANS_QUERY_ROOT, plansListKey } from "../lib/plans/plans-keys";

const SAFETY_REFETCH_MS = 60_000;
const INVALIDATE_COALESCE_MS = 250;

function usePlansLiveSubscription(
	enabled: boolean,
	source: PlanSourceScope,
	targetPlanId?: string,
): void {
	const client = usePlansClient();
	const queryClient = useQueryClient();

	useEffect(() => {
		if (!enabled) return;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let broad = false;
		const pendingIds = new Set<string>();

		const flush = () => {
			timer = null;
			const isBroad = broad;
			const ids = Array.from(pendingIds);
			broad = false;
			pendingIds.clear();

			if (targetPlanId) {
				if (isBroad || ids.includes(targetPlanId)) {
					void queryClient.invalidateQueries({ queryKey: planDetailKey(targetPlanId) });
				}
				return;
			}
			if (isBroad) {
				void queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT });
				return;
			}
			void queryClient.invalidateQueries({ queryKey: [...PLANS_QUERY_ROOT, "list"] });
			for (const id of ids) {
				void queryClient.invalidateQueries({ queryKey: planDetailKey(id) });
			}
		};

		const unsub = client.subscribe(
			(ev) => {
				if (targetPlanId && ev.planId && ev.planId !== targetPlanId) {
					return;
				}
				if (!ev.planId) {
					broad = true;
				} else {
					pendingIds.add(ev.planId);
				}
				if (!timer) {
					timer = setTimeout(flush, INVALIDATE_COALESCE_MS);
				}
			},
			{ source },
		);

		return () => {
			if (timer) clearTimeout(timer);
			unsub();
		};
	}, [client, queryClient, enabled, source, targetPlanId]);
}

export function usePlans(
	projectId?: string,
	opts?: { older?: boolean; enabled?: boolean; source?: PlanSourceScope },
) {
	const client = usePlansClient();
	const older = Boolean(opts?.older);
	const source: PlanSourceScope = opts?.source ?? "ao";
	const enabled = opts?.enabled ?? plansEnabled();

	usePlansLiveSubscription(enabled, source);

	return useQuery<PlanSummary[]>({
		queryKey: plansListKey(projectId, older, source),
		queryFn: () => client.list({ projectId, older, source }),
		enabled,
		refetchInterval: SAFETY_REFETCH_MS,
		staleTime: 10_000,
	});
}

export function usePlan(
	planId: string | undefined,
	opts?: { enabled?: boolean; source?: PlanSourceScope },
) {
	const client = usePlansClient();
	const source: PlanSourceScope = opts?.source ?? "ao";
	const enabled = Boolean(planId) && (opts?.enabled ?? plansEnabled());

	usePlansLiveSubscription(enabled, source, planId);

	return useQuery<PlanDetail>({
		queryKey: planDetailKey(planId ?? ""),
		queryFn: () => client.get(planId ?? ""),
		enabled,
		refetchInterval: SAFETY_REFETCH_MS,
		staleTime: 10_000,
	});
}
