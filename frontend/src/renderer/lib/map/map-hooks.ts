// Fork addition (Map): React Query hooks and SSE cache invalidation for the Map screen.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { codemapClient, type CodemapLayerRule, type CodemapLiveEvent, type CodemapOverview } from "./map-client";

export function codemapKey(projectId: string, checkout?: string, ...rest: unknown[]) {
	return ["codemap", projectId, checkout ?? "default", ...rest] as const;
}

export function useCodemapOverview(projectId: string, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "overview"),
		queryFn: ({ signal }) => codemapClient.overview(projectId, checkout, signal),
		enabled: Boolean(projectId),
	});
}

export function useCodemapGroup(projectId: string, group: string | null, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "group", group),
		queryFn: ({ signal }) => codemapClient.groupPackages(projectId, group!, checkout, signal),
		enabled: Boolean(projectId && group),
	});
}

export function useCodemapNode(projectId: string, node: string | null, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "node", node),
		queryFn: ({ signal }) => codemapClient.nodeFocus(projectId, node!, checkout, signal),
		enabled: Boolean(projectId && node),
	});
}

export function useCodemapData(projectId: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "data"),
		queryFn: ({ signal }) => codemapClient.dataView(projectId, checkout, signal),
		enabled: Boolean(projectId && enabled),
	});
}

export function useCodemapSearch(projectId: string, q: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "search", q),
		queryFn: ({ signal }) => codemapClient.search(projectId, q, checkout, 30, signal),
		enabled: Boolean(projectId && enabled && q.trim().length > 0),
	});
}

export function useCodemapTrace(projectId: string, from: string, to: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "trace", from, to),
		queryFn: ({ signal }) => codemapClient.trace(projectId, from, to, checkout, signal),
		enabled: Boolean(projectId && enabled),
	});
}

export function useCodemapChanges(projectId: string, base: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "changes", base),
		queryFn: ({ signal }) => codemapClient.changes(projectId, base, checkout, signal),
		enabled: Boolean(projectId && enabled),
	});
}

export function useCodemapCrewOverlay(projectId: string, jobId: string | null, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "crew", jobId),
		queryFn: ({ signal }) => codemapClient.crewOverlay(projectId, jobId!, checkout, signal),
		enabled: Boolean(projectId && enabled && jobId),
	});
}

export function useCodemapUpdateRules(projectId: string, checkout?: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (rules: CodemapLayerRule[]) => codemapClient.updateRules(projectId, rules, checkout),
		onSuccess: (data) => {
			qc.setQueryData(codemapKey(projectId, checkout, "overview"), data);
			void qc.invalidateQueries({ queryKey: ["codemap", projectId] });
		},
	});
}

export function useCodemapRebuild(projectId: string, checkout?: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: () => codemapClient.rebuild(projectId, checkout),
		onSuccess: (data) => {
			qc.setQueryData(codemapKey(projectId, checkout, "overview"), data);
			void qc.invalidateQueries({ queryKey: ["codemap", projectId] });
		},
	});
}

/** Subscribes to live codemap SSE events, coalescing invalidations on bursts and tracking live progress. */
export function useCodemapLiveEvents(projectId: string): CodemapLiveEvent | null {
	const qc = useQueryClient();
	const [lastEvent, setLastEvent] = useState<CodemapLiveEvent | null>(null);

	useEffect(() => {
		if (!projectId) return;
		let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
		let updated = false;
		const failedCheckouts = new Set<string | undefined>();
		// Refetching a failed map starts another build, so an error the overview already shows must not refetch.
		const errorsAlreadyShown = () => {
			const overview = qc.getQueryData<CodemapOverview>(codemapKey(projectId, undefined, "overview"));
			return overview?.status === "error" || !failedCheckouts.has(overview?.checkout);
		};
		const unsub = codemapClient.subscribeEvents(projectId, (ev) => {
			setLastEvent(ev);
			if (ev.kind === "updated") updated = true;
			else if (ev.kind === "error") failedCheckouts.add(ev.checkout);
			else return;
			if (!invalidateTimer) {
				invalidateTimer = setTimeout(() => {
					invalidateTimer = null;
					const skip = !updated && errorsAlreadyShown();
					updated = false;
					failedCheckouts.clear();
					if (skip) return;
					void qc.invalidateQueries({ queryKey: ["codemap", projectId] }, { cancelRefetch: false });
				}, 250);
			}
		});
		return () => {
			if (invalidateTimer) clearTimeout(invalidateTimer);
			unsub();
		};
	}, [projectId, qc]);

	return lastEvent;
}
