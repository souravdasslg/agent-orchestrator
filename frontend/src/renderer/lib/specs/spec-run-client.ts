// Fork addition (Specs): starts, follows and ends the runs in which agents write a project's specs.
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import { desktopApprovalHeaders } from "../desktop-approval";
import { SseStream, sseUrl } from "../sse-stream";
import type { SpecRunEvent } from "./spec-run";
import type { CurrentSpecRun, SpecRunInfo, StartSpecRunRequest } from "./specs-types";

/** One piece of a run's log. A run that is kept or discarded sends nothing more. */
export interface SpecRunMessage {
	seq: number;
	state: SpecRunInfo["state"];
	events: SpecRunEvent[];
}

export interface SpecRunsClient {
	current(projectId: string, signal?: AbortSignal): Promise<CurrentSpecRun>;
	start(projectId: string, input: StartSpecRunRequest): Promise<SpecRunInfo>;
	stop(projectId: string, runId: string): Promise<SpecRunInfo>;
	goOn(projectId: string, runId: string): Promise<SpecRunInfo>;
	keep(projectId: string, runId: string, featureIds: string[]): Promise<SpecRunInfo>;
	discard(projectId: string, runId: string): Promise<SpecRunInfo>;
	/** Sends everything so far first, then what is new. */
	follow(projectId: string, runId: string, onMessage: (message: SpecRunMessage) => void, onLost: () => void): () => void;
}

const RUNS = "/api/v1/projects/{id}/specs/runs";

export const daemonSpecRuns: SpecRunsClient = {
	async current(projectId, signal) {
		const { data, error } = await apiClient.GET(`${RUNS}/current`, { params: { path: { id: projectId } }, signal });
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async start(projectId, input) {
		const { data, error } = await apiClient.POST(RUNS, { params: { path: { id: projectId } }, body: input });
		if (error || !data) throw apiErrorException(error);
		return data.run;
	},
	async stop(projectId, runId) {
		const { data, error } = await apiClient.POST(`${RUNS}/{runId}/stop`, { params: { path: { id: projectId, runId } }, headers: await desktopApprovalHeaders() });
		if (error || !data) throw apiErrorException(error);
		return data.run;
	},
	async goOn(projectId, runId) {
		const { data, error } = await apiClient.POST(`${RUNS}/{runId}/continue`, { params: { path: { id: projectId, runId } }, headers: await desktopApprovalHeaders() });
		if (error || !data) throw apiErrorException(error);
		return data.run;
	},
	async keep(projectId, runId, featureIds) {
		const { data, error } = await apiClient.POST(`${RUNS}/{runId}/keep`, {
			params: { path: { id: projectId, runId } },
			headers: await desktopApprovalHeaders(),
			body: { featureIds },
		});
		if (error || !data) throw apiErrorException(error);
		return data.run;
	},
	async discard(projectId, runId) {
		const { data, error } = await apiClient.POST(`${RUNS}/{runId}/discard`, { params: { path: { id: projectId, runId } }, headers: await desktopApprovalHeaders() });
		if (error || !data) throw apiErrorException(error);
		return data.run;
	},
	follow(projectId, runId, onMessage, onLost) {
		let seen = 0;
		const stream = new SseStream<string>({
			urlFor: (baseUrl, id) => sseUrl(baseUrl, `/api/v1/projects/${encodeURIComponent(projectId)}/specs/runs/${encodeURIComponent(id)}/events?after=${seen}`),
			eventType: "run",
			onEvent: (event) => {
				const message = JSON.parse((event as MessageEvent<string>).data) as SpecRunMessage;
				seen = message.seq;
				onMessage(message);
				if (isClosed(message.state)) stream.setTarget(null);
			},
			onReady: () => undefined,
			onLost,
		});
		stream.setTarget(runId);
		return () => stream.setTarget(null);
	},
};

export const isClosed = (state: SpecRunInfo["state"]) => state === "kept" || state === "discarded";
