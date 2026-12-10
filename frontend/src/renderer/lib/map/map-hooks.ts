// Fork addition (Map): React Query hooks and SSE cache invalidation for the Map screen.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { codemapClient, type CodemapLayerRule, type CodemapLiveEvent } from "./map-client";

export function codemapKey(projectId: string, checkout?: string, ...rest: unknown[]) {
	return ["codemap", projectId, checkout ?? "default", ...rest] as const;
}

export function useCodemapOverview(projectId: string, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "overview"),
		queryFn: () => codemapClient.overview(projectId, checkout),
		enabled: Boolean(projectId),
	});
}

export function useCodemapGroup(projectId: string, group: string | null, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "group", group),
		queryFn: () => codemapClient.groupPackages(projectId, group!, checkout),
		enabled: Boolean(projectId && group),
	});
}

export function useCodemapNode(projectId: string, node: string | null, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "node", node),
		queryFn: () => codemapClient.nodeFocus(projectId, node!, checkout),
		enabled: Boolean(projectId && node),
	});
}

export function useCodemapData(projectId: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "data"),
		queryFn: () => codemapClient.dataView(projectId, checkout),
		enabled: Boolean(projectId && enabled),
	});
}

export function useCodemapSearch(projectId: string, q: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "search", q),
		queryFn: () => codemapClient.search(projectId, q, checkout),
		enabled: Boolean(projectId && enabled && q.trim().length > 0),
	});
}

export function useCodemapTrace(projectId: string, from: string, to: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "trace", from, to),
		queryFn: () => codemapClient.trace(projectId, from, to, checkout),
		enabled: Boolean(projectId && enabled),
	});
}

export function useCodemapChanges(projectId: string, base: string, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "changes", base),
		queryFn: () => codemapClient.changes(projectId, base, checkout),
		enabled: Boolean(projectId && enabled),
	});
}

export function useCodemapCrewOverlay(projectId: string, jobId: string | null, enabled: boolean, checkout?: string) {
	return useQuery({
		queryKey: codemapKey(projectId, checkout, "crew", jobId),
		queryFn: () => codemapClient.crewOverlay(projectId, jobId!, checkout),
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

/** Subscribes to live codemap SSE events, invalidating queries on updates and tracking live progress. */
export function useCodemapLiveEvents(projectId: string): CodemapLiveEvent | null {
	const qc = useQueryClient();
	const [lastEvent, setLastEvent] = useState<CodemapLiveEvent | null>(null);

	useEffect(() => {
		if (!projectId) return;
		return codemapClient.subscribeEvents(projectId, (ev) => {
			setLastEvent(ev);
			if (ev.kind === "updated") {
				void qc.invalidateQueries({ queryKey: ["codemap", projectId] });
			}
		});
	}, [projectId, qc]);

	return lastEvent;
}
