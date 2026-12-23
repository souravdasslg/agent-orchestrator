// Fork addition (Specs): daemon HTTP + SSE client, preview fake adapter, and React query hooks.
import { queryOptions, useQueries, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { createContext, useContext, useEffect } from "react";
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import { desktopApprovalHeaders as desktopSpecHeaders } from "../desktop-approval";
import { usesPreviewWorkspaceData } from "../preview-mode";
import { SseStream, sseUrl } from "../sse-stream";
import { daemonSpecRuns, type SpecRunsClient } from "./spec-run-client";
import type {
	CreateSpecRequest,
	SpecDiffResult,
	SpecExportResponse,
	SpecFileDetail,
	SpecParseResponse,
	SpecProposal,
	SpecTree,
	SpecTreeEntry,
	SpecVersionContent,
	SpecVersionEntry,
	SpecWriteResult,
	UpdateSpecRequest,
} from "./specs-types";

export interface SpecsClient {
	parseMarkdown?(content: string, signal?: AbortSignal): Promise<SpecParseResponse>;
	getTree(projectId: string, signal?: AbortSignal): Promise<SpecTree>;
	getFile(projectId: string, path: string, signal?: AbortSignal): Promise<SpecFileDetail>;
	getHistory(projectId: string, path: string, signal?: AbortSignal): Promise<SpecVersionEntry[]>;
	getVersion(projectId: string, path: string, version: number, signal?: AbortSignal): Promise<SpecVersionContent>;
	getDiff(projectId: string, path: string, from: number, to: number, signal?: AbortSignal): Promise<SpecDiffResult>;
	createFeature(projectId: string, input: CreateSpecRequest): Promise<SpecWriteResult>;
	updateFeature(projectId: string, input: UpdateSpecRequest): Promise<SpecWriteResult>;
	listProposals(projectId: string, state?: string, signal?: AbortSignal): Promise<SpecProposal[]>;
	acceptProposal(projectId: string, proposalId: string): Promise<SpecProposal>;
	rejectProposal(projectId: string, proposalId: string, note?: string): Promise<SpecProposal>;
	replyProposal(projectId: string, proposalId: string, message: string): Promise<SpecProposal>;
	dismissRecheck(projectId: string, featureId: string, requirementId?: string): Promise<void>;
	exportMarkdown(projectId: string): Promise<SpecExportResponse>;
	moveCrewFeatures?(projectId: string): Promise<{ movedCount: number; alreadyMoved?: boolean; paths: string[] }>;
	importSpecs(projectId: string): Promise<{ importedCount: number }>;
	subscribe(projectId: string, onChange: () => void): () => void;
	runs: SpecRunsClient;
}

export const SPECS_QUERY_ROOT = ["specs"] as const;

interface ProjectSpecStream {
	listeners: Set<() => void>;
	stream: SseStream<string>;
}

const specStreams = new Map<string, ProjectSpecStream>();

function openSpecStream(projectId: string): ProjectSpecStream {
	const listeners = new Set<() => void>();
	const emit = () => {
		for (const fn of listeners) fn();
	};
	const stream = new SseStream<string>({
		urlFor: (baseUrl, id) => sseUrl(baseUrl, `/api/v1/projects/${encodeURIComponent(id)}/specs/events`),
		eventType: "changed",
		onEvent: emit,
		onReady: emit,
	});
	const entry = { listeners, stream };
	specStreams.set(projectId, entry);
	return entry;
}

function subscribeSpecEvents(projectId: string, onChange: () => void): () => void {
	const entry = specStreams.get(projectId) ?? openSpecStream(projectId);
	entry.listeners.add(onChange);
	entry.stream.setTarget(projectId);
	return () => {
		if (specStreams.get(projectId) !== entry) return;
		entry.listeners.delete(onChange);
		if (entry.listeners.size > 0) return;
		specStreams.delete(projectId);
		entry.stream.setTarget(null);
	};
}

export const daemonSpecsClient: SpecsClient = {
	async parseMarkdown(content, signal) {
		const { data, error } = await apiClient.POST("/api/v1/specs/parse", {
			body: { content },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async getTree(projectId, signal) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs", {
			params: { path: { id: projectId } },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async getFile(projectId, path, signal) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs/file", {
			params: { path: { id: projectId }, query: { path } },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async getHistory(projectId, path, signal) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs/history", {
			params: { path: { id: projectId }, query: { path } },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data.versions ?? [];
	},
	async getVersion(projectId, path, version, signal) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs/version", {
			params: { path: { id: projectId }, query: { path, version } },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async getDiff(projectId, path, from, to, signal) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs/diff", {
			params: { path: { id: projectId }, query: { path, from, to } },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async createFeature(projectId, input) {
		const headers = await desktopSpecHeaders();
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/specs", {
			params: { path: { id: projectId } },
			headers,
			body: input,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async updateFeature(projectId, input) {
		const headers = await desktopSpecHeaders();
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/specs/file", {
			params: { path: { id: projectId } },
			headers,
			body: input,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async listProposals(projectId, state, signal) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs/proposals", {
			params: { path: { id: projectId }, query: state ? { state } : {} },
			signal,
		});
		if (error || !data) throw apiErrorException(error);
		return data.proposals ?? [];
	},
	async acceptProposal(projectId, proposalId) {
		const headers = await desktopSpecHeaders();
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/specs/proposals/{proposalId}/accept", {
			params: { path: { id: projectId, proposalId } },
			headers,
		});
		if (error || !data) throw apiErrorException(error);
		return data.proposal;
	},
	async rejectProposal(projectId, proposalId, note) {
		const headers = await desktopSpecHeaders();
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/specs/proposals/{proposalId}/reject", {
			params: { path: { id: projectId, proposalId } },
			headers,
			body: note ? { note } : {},
		});
		if (error || !data) throw apiErrorException(error);
		return data.proposal;
	},
	async replyProposal(projectId, proposalId, message) {
		const headers = await desktopSpecHeaders();
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/specs/proposals/{proposalId}/reply", {
			params: { path: { id: projectId, proposalId } },
			headers,
			body: { message },
		});
		if (error || !data) throw apiErrorException(error);
		return data.proposal;
	},
	async dismissRecheck(projectId, featureId, requirementId) {
		const headers = await desktopSpecHeaders();
		const { error } = await apiClient.POST("/api/v1/projects/{id}/specs/recheck/dismiss", {
			params: { path: { id: projectId } },
			headers,
			body: requirementId ? { featureId, requirementId } : { featureId },
		});
		if (error) throw apiErrorException(error);
	},
	async exportMarkdown(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/specs/export", {
			params: { path: { id: projectId } },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async moveCrewFeatures(projectId) {
		const headers = await desktopSpecHeaders();
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/specs/move-crew-features", {
			params: { path: { id: projectId } },
			headers,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async importSpecs(projectId) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/specs/import", {
			params: { path: { id: projectId } },
			body: {},
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	subscribe: subscribeSpecEvents,
	runs: daemonSpecRuns,
};

const loadSpecsFake = (projectId: string) => import("./specs-fake").then((m) => m.getSharedSpecsFake(projectId));
const loadRunsFake = (projectId: string) => import("./spec-run-fake").then((m) => m.getSharedSpecRunsFake(projectId));

export const previewSpecsClient: SpecsClient = {
	async parseMarkdown(content) {
		const { parseSpecMarkdown } = await import("./spec-parse");
		const res = parseSpecMarkdown(content);
		return res.ok ? { doc: res.doc } : { parseError: res.error };
	},
	getTree: async (projectId) => (await loadSpecsFake(projectId)).getTree(projectId),
	getFile: async (projectId, path) => (await loadSpecsFake(projectId)).getFile(projectId, path),
	getHistory: async (projectId, path) => (await loadSpecsFake(projectId)).getHistory(projectId, path),
	getVersion: async (projectId, path, version) => (await loadSpecsFake(projectId)).getVersion(projectId, path, version),
	getDiff: async (projectId, path, from, to) => (await loadSpecsFake(projectId)).getDiff(projectId, path, from, to),
	createFeature: async (projectId, input) => (await loadSpecsFake(projectId)).createFeature(projectId, input),
	updateFeature: async (projectId, input) => (await loadSpecsFake(projectId)).updateFeature(projectId, input),
	listProposals: async (projectId, state) => (await loadSpecsFake(projectId)).listProposals(projectId, state),
	acceptProposal: async (projectId, proposalId) => (await loadSpecsFake(projectId)).acceptProposal(projectId, proposalId),
	rejectProposal: async (projectId, proposalId, note) => (await loadSpecsFake(projectId)).rejectProposal(projectId, proposalId, note),
	replyProposal: async (projectId, proposalId) => (await loadSpecsFake(projectId)).replyProposal(projectId, proposalId),
	dismissRecheck: async (projectId, featureId, reqId) => (await loadSpecsFake(projectId)).dismissRecheck(projectId, featureId, reqId),
	exportMarkdown: async (projectId) => (await loadSpecsFake(projectId)).exportMarkdown(projectId),
	moveCrewFeatures: async () => ({ movedCount: 0, alreadyMoved: true, paths: [] }),
	importSpecs: async (projectId) => (await loadSpecsFake(projectId)).importSpecs(),
	subscribe(projectId, onChange) {
		let unsub: (() => void) | undefined;
		let disposed = false;
		void loadSpecsFake(projectId).then((fake) => {
			if (!disposed) unsub = fake.subscribe(projectId, onChange);
		});
		return () => {
			disposed = true;
			unsub?.();
		};
	},
	runs: {
		current: async (projectId) => (await loadRunsFake(projectId)).current(),
		start: async (projectId, input) => (await loadRunsFake(projectId)).start(projectId, input),
		stop: async (projectId) => (await loadRunsFake(projectId)).stop(),
		goOn: async (projectId) => (await loadRunsFake(projectId)).goOn(),
		keep: async (projectId, runId, featureIds) => (await loadRunsFake(projectId)).keep(projectId, runId, featureIds),
		discard: async (projectId) => (await loadRunsFake(projectId)).discard(),
		follow(projectId, runId, onMessage) {
			let unsub: (() => void) | undefined;
			let disposed = false;
			void loadRunsFake(projectId).then((fake) => {
				if (!disposed) unsub = fake.follow(projectId, runId, onMessage);
			});
			return () => {
				disposed = true;
				unsub?.();
			};
		},
	},
};

export const appSpecsClient: SpecsClient = usesPreviewWorkspaceData ? previewSpecsClient : daemonSpecsClient;

export const SpecsClientContext = createContext<SpecsClient | null>(null);

export function useSpecsClient(): SpecsClient {
	return useContext(SpecsClientContext) ?? appSpecsClient;
}

/** Leaves loaded files alone, apart from the one at `path`: useSpecFiles refetches those whose hash in the tree changed. */
export function invalidateSpecs(queryClient: QueryClient, projectId: string, path?: string): void {
	void queryClient.invalidateQueries({
		queryKey: [...SPECS_QUERY_ROOT, projectId],
		predicate: ({ queryKey, state }) => queryKey[2] !== "file" || state.data === undefined || queryKey[3] === path,
	});
}

export function useSpecsLiveSubscription(projectId: string, enabled = true): void {
	const client = useSpecsClient();
	const queryClient = useQueryClient();
	useEffect(() => {
		if (!enabled || !projectId) return;
		return client.subscribe(projectId, () => invalidateSpecs(queryClient, projectId));
	}, [client, enabled, projectId, queryClient]);
}

export function useSpecsTree(projectId: string, enabled = true, live = enabled) {
	const client = useSpecsClient();
	useSpecsLiveSubscription(projectId, live);
	return useQuery({
		queryKey: [...SPECS_QUERY_ROOT, projectId, "tree"],
		queryFn: ({ signal }) => client.getTree(projectId, signal),
		enabled: Boolean(projectId) && enabled,
		staleTime: 10_000,
	});
}

function specFileQuery(client: SpecsClient, projectId: string, relPath: string) {
	return queryOptions({
		queryKey: [...SPECS_QUERY_ROOT, projectId, "file", relPath],
		queryFn: ({ signal }) => client.getFile(projectId, relPath, signal),
		staleTime: Number.POSITIVE_INFINITY,
	});
}

const fileData = (results: Array<UseQueryResult<SpecFileDetail>>) => results.map((r) => r.data);

/** Every feature's file, in the order of `entries`. */
export function useSpecFiles(projectId: string, entries: readonly SpecTreeEntry[]) {
	const client = useSpecsClient();
	const queryClient = useQueryClient();
	useEffect(() => {
		for (const entry of entries) {
			const { queryKey } = specFileQuery(client, projectId, entry.path);
			const loaded = queryClient.getQueryData(queryKey);
			if (loaded && loaded.hash !== entry.fileHash) void queryClient.invalidateQueries({ queryKey, exact: true });
		}
	}, [client, entries, projectId, queryClient]);
	return useQueries({ queries: entries.map((entry) => specFileQuery(client, projectId, entry.path)), combine: fileData });
}

export function useSpecHistory(projectId: string, relPath: string | null, enabled = true) {
	const client = useSpecsClient();
	return useQuery({
		queryKey: [...SPECS_QUERY_ROOT, projectId, "history", relPath ?? ""],
		queryFn: ({ signal }) => client.getHistory(projectId, relPath!, signal),
		enabled: Boolean(projectId && relPath && enabled),
		staleTime: 10_000,
	});
}

export function useSpecProposals(projectId: string, state?: string) {
	const client = useSpecsClient();
	return useQuery({
		queryKey: [...SPECS_QUERY_ROOT, projectId, "proposals", state ?? "all"],
		queryFn: ({ signal }) => client.listProposals(projectId, state, signal),
		enabled: Boolean(projectId),
		staleTime: 10_000,
	});
}
