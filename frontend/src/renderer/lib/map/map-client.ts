// Fork addition (Map): typed daemon API client and resilient SSE event stream for codemap.
import type { components } from "../../../api/schema";
import {
	apiClient,
	eventStreamBaseUrl,
	getApiBaseUrl,
	hasTrustedApiBaseUrl,
	subscribeApiBaseUrl,
} from "../api-client";
import { apiErrorException } from "../api-error-exception";

const SSE_RECONNECT_BASE_MS = 1_000;
const SSE_RECONNECT_MAX_MS = 30_000;

export type CodemapOverviewGroup = components["schemas"]["CodemapOverviewGroup"];
export type CodemapPackageSummary = components["schemas"]["CodemapPackageSummary"];
export type CodemapOverview = components["schemas"]["CodemapOverviewResponse"];
export type CodemapGroupPackages = components["schemas"]["CodemapGroupPackagesResponse"];
export type CodemapNodeFocus = components["schemas"]["CodemapNodeFocusResponse"];
export type CodemapDataView = components["schemas"]["CodemapDataViewResponse"];
export type CodemapSearchResponse = components["schemas"]["CodemapSearchResponse"];
export type CodemapSearchHit = components["schemas"]["CodemapSearchHit"];
export type CodemapTrace = components["schemas"]["CodemapTraceResponse"];
export type CodemapTraceHop = components["schemas"]["CodemapTraceHop"];
export type CodemapChanges = components["schemas"]["CodemapChangesResponse"];
export type CodemapCrewOverlay = components["schemas"]["CodemapCrewOverlayResponse"];
export type CodemapLayerRule = components["schemas"]["CodemapLayerRule"];
export type CodemapRollup = components["schemas"]["CodemapRollupRecord"];
export type CodemapLayerDef = components["schemas"]["CodemapLayerDef"];

export interface CodemapLiveEvent {
	kind: "progress" | "refreshing" | "updated" | "error";
	projectId: string;
	checkout?: string;
	phase?: string;
	done?: number;
	total?: number;
	changedFiles?: number;
	changedGroups?: string[];
	builtAt?: string;
	error?: string;
}

export const codemapClient = {
	async overview(projectId: string, checkout?: string, signal?: AbortSignal): Promise<CodemapOverview> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap", {
			params: { path: { id: projectId }, query: checkout ? { checkout } : {} },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async groupPackages(projectId: string, group: string, checkout?: string, signal?: AbortSignal): Promise<CodemapGroupPackages> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/groups/{group}", {
			params: { path: { id: projectId, group: encodeURIComponent(group) }, query: checkout ? { checkout } : {} },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async nodeFocus(projectId: string, node: string, checkout?: string, signal?: AbortSignal): Promise<CodemapNodeFocus> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/nodes/{node}", {
			params: { path: { id: projectId, node: encodeURIComponent(node) }, query: checkout ? { checkout } : {} },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async dataView(projectId: string, checkout?: string, signal?: AbortSignal): Promise<CodemapDataView> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/data", {
			params: { path: { id: projectId }, query: checkout ? { checkout } : {} },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async search(projectId: string, q: string, checkout?: string, limit = 30, signal?: AbortSignal): Promise<CodemapSearchResponse> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/search", {
			params: { path: { id: projectId }, query: { q, limit, ...(checkout ? { checkout } : {}) } },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async trace(projectId: string, from?: string, to?: string, checkout?: string, signal?: AbortSignal): Promise<CodemapTrace> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/trace", {
			params: {
				path: { id: projectId },
				query: { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(checkout ? { checkout } : {}) },
			},
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async changes(projectId: string, base?: string, checkout?: string, signal?: AbortSignal): Promise<CodemapChanges> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/changes", {
			params: {
				path: { id: projectId },
				query: { ...(base ? { base } : {}), ...(checkout ? { checkout } : {}) },
			},
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async crewOverlay(projectId: string, jobId: string, checkout?: string, signal?: AbortSignal): Promise<CodemapCrewOverlay> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/crew/{jobId}", {
			params: { path: { id: projectId, jobId }, query: checkout ? { checkout } : {} },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async updateRules(projectId: string, rules: CodemapLayerRule[], checkout?: string): Promise<CodemapOverview> {
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/codemap/rules", {
			params: { path: { id: projectId }, query: checkout ? { checkout } : {} },
			body: { rules },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async rebuild(projectId: string, checkout?: string): Promise<CodemapOverview> {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/codemap/rebuild", {
			params: { path: { id: projectId }, query: checkout ? { checkout } : {} },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	subscribeEvents(projectId: string, onEvent: (ev: CodemapLiveEvent) => void): () => void {
		if (typeof EventSource === "undefined") return () => undefined;
		let closed = false;
		let es: EventSource | null = null;
		let retryTimer: ReturnType<typeof setTimeout> | null = null;
		let attempt = 0;

		const cleanupStream = () => {
			if (retryTimer) {
				clearTimeout(retryTimer);
				retryTimer = null;
			}
			if (es) {
				es.close();
				es = null;
			}
		};

		const connect = () => {
			if (closed || !hasTrustedApiBaseUrl()) return;
			cleanupStream();
			const base = eventStreamBaseUrl(getApiBaseUrl());
			const url = `${base}/api/v1/projects/${encodeURIComponent(projectId)}/codemap/events`;
			const next = new EventSource(url);
			es = next;
			const handle = (raw: MessageEvent) => {
				try {
					const parsed = JSON.parse(String(raw.data)) as CodemapLiveEvent;
					if (parsed && parsed.kind) onEvent(parsed);
				} catch {
					// Ignore malformed event payloads.
				}
			};
			next.addEventListener("ready", () => {
				attempt = 0;
			});
			for (const name of ["progress", "refreshing", "updated", "error"] as const) {
				next.addEventListener(name, handle as EventListener);
			}
			next.onerror = () => {
				if (closed || es !== next) return;
				next.close();
				es = null;
				const delay = Math.min(SSE_RECONNECT_MAX_MS, SSE_RECONNECT_BASE_MS * 2 ** attempt);
				attempt = Math.min(attempt + 1, 6);
				retryTimer = setTimeout(connect, delay);
			};
		};

		const stopBaseSub = subscribeApiBaseUrl(() => {
			attempt = 0;
			connect();
		});
		connect();

		return () => {
			closed = true;
			stopBaseSub();
			cleanupStream();
		};
	},
};
