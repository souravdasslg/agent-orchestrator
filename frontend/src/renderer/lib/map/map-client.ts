// Fork addition (Map): typed daemon API client and SSE event stream for codemap.
import type { components } from "../../../api/schema";
import { apiClient, getApiBaseUrl } from "../api-client";
import { apiErrorException } from "../api-error-exception";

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
export type CodemapOverviewGroup = components["schemas"]["CodemapOverviewGroup"];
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
	async overview(projectId: string, checkout?: string): Promise<CodemapOverview> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap", {
			params: { path: { id: projectId }, query: checkout ? { checkout } : {} },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async groupPackages(projectId: string, group: string, checkout?: string): Promise<CodemapGroupPackages> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/groups/{group}", {
			params: { path: { id: projectId, group: encodeURIComponent(group) }, query: checkout ? { checkout } : {} },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async nodeFocus(projectId: string, node: string, checkout?: string): Promise<CodemapNodeFocus> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/nodes/{node}", {
			params: { path: { id: projectId, node: encodeURIComponent(node) }, query: checkout ? { checkout } : {} },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async dataView(projectId: string, checkout?: string): Promise<CodemapDataView> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/data", {
			params: { path: { id: projectId }, query: checkout ? { checkout } : {} },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async search(projectId: string, q: string, checkout?: string, limit = 30): Promise<CodemapSearchResponse> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/search", {
			params: { path: { id: projectId }, query: { q, limit, ...(checkout ? { checkout } : {}) } },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async trace(projectId: string, from?: string, to?: string, checkout?: string): Promise<CodemapTrace> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/trace", {
			params: {
				path: { id: projectId },
				query: { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(checkout ? { checkout } : {}) },
			},
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async changes(projectId: string, base?: string, checkout?: string): Promise<CodemapChanges> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/changes", {
			params: {
				path: { id: projectId },
				query: { ...(base ? { base } : {}), ...(checkout ? { checkout } : {}) },
			},
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},

	async crewOverlay(projectId: string, jobId: string, checkout?: string): Promise<CodemapCrewOverlay> {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/codemap/crew/{jobId}", {
			params: { path: { id: projectId, jobId }, query: checkout ? { checkout } : {} },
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
		const base = getApiBaseUrl();
		const url = `${base}/api/v1/projects/${encodeURIComponent(projectId)}/codemap/events`;
		const es = new EventSource(url);
		const handle = (raw: MessageEvent) => {
			try {
				const parsed = JSON.parse(String(raw.data)) as CodemapLiveEvent;
				if (parsed && parsed.kind) onEvent(parsed);
			} catch {
				// Ignore malformed event payloads.
			}
		};
		for (const name of ["progress", "refreshing", "updated", "error"] as const) {
			es.addEventListener(name, handle as EventListener);
		}
		return () => {
			es.close();
		};
	},
};
