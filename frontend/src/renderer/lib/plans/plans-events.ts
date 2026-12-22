// Fork addition (Plans). Shared single EventSource on /api/v1/plans/events,
// opened only while at least one plan view is mounted and closed on last unmount.

import {
	defaultSseTransport,
	SSE_READY_EVENT_TYPE,
	SseStream,
	sseUrl,
	type SseStreamTransport,
} from "../sse-stream";
import type { PlanChangeEvent, PlanSourceScope } from "./plans-types";

export { EVENTSOURCE_CLOSED, type EventSourceLike } from "../sse-stream";

export const PLANS_EVENT_TYPE = "plans_changed";
export const PLANS_READY_EVENT_TYPE = SSE_READY_EVENT_TYPE;

export interface PlansEventStreamTransport extends SseStreamTransport {
	urlForStream: (baseUrl: string, scope: PlanSourceScope) => string;
}

const defaultTransport: PlansEventStreamTransport = {
	...defaultSseTransport,
	urlForStream: (baseUrl, scope) => sseUrl(baseUrl, `/api/v1/plans/events?source=${scope}`),
};

function planIdOf(event: Event): string {
	if ("data" in event) {
		try {
			const parsed = JSON.parse(String((event as MessageEvent).data)) as { planId?: unknown };
			if (typeof parsed?.planId === "string") return parsed.planId;
		} catch {
			// Malformed frame falls back to broad invalidation.
		}
	}
	return "";
}

export class PlansEventStream {
	private listeners = new Map<(ev: PlanChangeEvent) => void, PlanSourceScope>();
	private readonly stream: SseStream<PlanSourceScope>;

	constructor(transport?: Partial<PlansEventStreamTransport>) {
		const merged = { ...defaultTransport, ...transport };
		this.stream = new SseStream<PlanSourceScope>({
			urlFor: merged.urlForStream,
			eventType: PLANS_EVENT_TYPE,
			onEvent: (event) => this.emit({ planId: planIdOf(event) }),
			// Ready also covers changes made before the stream opened or during reconnect.
			onReady: () => this.emit({ planId: "" }),
			transport: merged,
		});
	}

	private emit(ev: PlanChangeEvent): void {
		for (const listener of this.listeners.keys()) {
			listener(ev);
		}
	}

	subscribe(listener: (ev: PlanChangeEvent) => void, opts?: { source?: PlanSourceScope }): () => void {
		this.listeners.set(listener, opts?.source ?? "ao");
		this.stream.setTarget(this.desiredScope());
		return () => {
			this.listeners.delete(listener);
			this.stream.setTarget(this.desiredScope());
		};
	}

	subscriberCount(): number {
		return this.listeners.size;
	}

	isOpen(): boolean {
		return this.stream.isOpen();
	}

	isConnected(): boolean {
		return this.stream.isConnected();
	}

	currentScope(): PlanSourceScope | null {
		return this.stream.currentTarget();
	}

	private desiredScope(): PlanSourceScope | null {
		if (this.listeners.size === 0) return null;
		return [...this.listeners.values()].includes("all") ? "all" : "ao";
	}
}

export const sharedPlansEventStream = new PlansEventStream();
