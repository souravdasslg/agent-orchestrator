// Fork addition (Plans). Shared single EventSource on /api/v1/plans/events,
// opened only while at least one plan view is mounted and closed on last unmount.
// Waits for a trusted API base URL, reopens on base changes, refetches on ready,
// and retries with backoff using the shared sse-backoff helper.

import {
	eventStreamBaseUrl,
	getApiBaseUrl,
	hasTrustedApiBaseUrl,
	subscribeApiBaseUrl,
} from "../api-client";
import { computeSseRetryDelayMs } from "../sse-backoff";
import type { PlanChangeEvent, PlanSourceScope } from "./plans-types";

export const PLANS_EVENT_TYPE = "plans_changed";
export const PLANS_READY_EVENT_TYPE = "ready";
export const EVENTSOURCE_CLOSED = 2;

export interface EventSourceLike {
	readyState?: number;
	onerror?: ((ev: Event) => unknown) | null;
	addEventListener(type: string, listener: EventListener): void;
	removeEventListener(type: string, listener: EventListener): void;
	close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

export interface PlansEventStreamTransport {
	hasTrustedBase: () => boolean;
	getBaseUrl: () => string;
	subscribeBaseUrl: (listener: () => void) => () => void;
	urlForStream: (baseUrl: string, scope: PlanSourceScope) => string;
	createEventSource: EventSourceFactory;
	retryDelayMs: (failures: number) => number;
}

const defaultTransport: PlansEventStreamTransport = {
	hasTrustedBase: () => hasTrustedApiBaseUrl(),
	getBaseUrl: () => getApiBaseUrl(),
	subscribeBaseUrl: (listener) => subscribeApiBaseUrl(listener),
	urlForStream: (baseUrl, scope) => {
		const streamBase = baseUrl ? eventStreamBaseUrl(baseUrl) : "";
		return `${streamBase}/api/v1/plans/events?source=${scope}`;
	},
	createEventSource: (url: string) => new EventSource(url) as unknown as EventSourceLike,
	retryDelayMs: (failures) => computeSseRetryDelayMs(failures),
};

export class PlansEventStream {
	private listeners = new Map<(ev: PlanChangeEvent) => void, PlanSourceScope>();
	private source: EventSourceLike | null = null;
	private activeScope: PlanSourceScope | null = null;
	private activeBaseUrl: string | undefined;
	private stopBaseUrl: (() => void) | null = null;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private failures = 0;
	private connected = false;
	private readonly transport: PlansEventStreamTransport;

	constructor(transport?: Partial<PlansEventStreamTransport>) {
		this.transport = { ...defaultTransport, ...transport };
	}

	private readonly onMessage: EventListener = (event: Event) => {
		let planId = "";
		if ("data" in event) {
			try {
				const parsed = JSON.parse(String((event as MessageEvent).data)) as { planId?: unknown };
				if (typeof parsed?.planId === "string") {
					planId = parsed.planId;
				}
			} catch {
				// Malformed frame falls back to broad invalidation.
			}
		}
		this.emit({ planId });
	};

	private readonly onReady: EventListener = () => {
		this.failures = 0;
		this.connected = true;
		// Ready also covers changes made before the stream opened or during reconnect.
		this.emit({ planId: "" });
	};

	private emit(ev: PlanChangeEvent): void {
		for (const listener of this.listeners.keys()) {
			listener(ev);
		}
	}

	subscribe(listener: (ev: PlanChangeEvent) => void, opts?: { source?: PlanSourceScope }): () => void {
		const scope: PlanSourceScope = opts?.source ?? "ao";
		const wasEmpty = this.listeners.size === 0;
		this.listeners.set(listener, scope);
		if (wasEmpty && !this.stopBaseUrl) {
			this.stopBaseUrl = this.transport.subscribeBaseUrl(() => this.syncConnection());
		}
		this.syncConnection();
		return () => {
			this.listeners.delete(listener);
			if (this.listeners.size === 0 && this.stopBaseUrl) {
				this.stopBaseUrl();
				this.stopBaseUrl = null;
			}
			this.syncConnection();
		};
	}

	subscriberCount(): number {
		return this.listeners.size;
	}

	isOpen(): boolean {
		return this.source !== null;
	}

	isConnected(): boolean {
		return this.connected && this.source !== null;
	}

	currentScope(): PlanSourceScope | null {
		return this.activeScope;
	}

	private desiredScope(): PlanSourceScope | null {
		if (this.listeners.size === 0) return null;
		for (const scope of this.listeners.values()) {
			if (scope === "all") return "all";
		}
		return "ao";
	}

	private syncConnection(): void {
		const wanted = this.desiredScope();
		if (wanted === null) {
			this.failures = 0;
			this.close();
			return;
		}
		if (!this.transport.hasTrustedBase()) {
			this.close();
			return;
		}
		const baseUrl = this.transport.getBaseUrl();
		if (this.activeScope === wanted && this.activeBaseUrl === baseUrl && (this.source || this.retryTimer)) {
			return;
		}
		this.close();
		this.open(baseUrl, wanted);
	}

	private open(baseUrl: string, scope: PlanSourceScope): void {
		if (this.source) return;
		if (this.transport.createEventSource === defaultTransport.createEventSource && typeof EventSource === "undefined") {
			return;
		}
		try {
			const url = this.transport.urlForStream(baseUrl, scope);
			const next = this.transport.createEventSource(url);
			this.source = next;
			this.activeScope = scope;
			this.activeBaseUrl = baseUrl;
			this.connected = false;
			next.addEventListener(PLANS_READY_EVENT_TYPE, this.onReady);
			next.addEventListener(PLANS_EVENT_TYPE, this.onMessage);
			next.onerror = () => {
				if (this.source !== next) return;
				if (next.readyState !== undefined && next.readyState !== EVENTSOURCE_CLOSED) return;
				this.closeSourceOnly();
				this.failures += 1;
				const delay = this.transport.retryDelayMs(this.failures);
				this.retryTimer = setTimeout(() => {
					this.retryTimer = null;
					this.syncConnection();
				}, delay);
			};
		} catch {
			this.source = null;
			this.activeScope = null;
			this.activeBaseUrl = undefined;
			this.connected = false;
		}
	}

	private closeSourceOnly(): void {
		const cur = this.source;
		this.source = null;
		this.connected = false;
		if (!cur) return;
		try {
			cur.onerror = null;
			cur.removeEventListener(PLANS_READY_EVENT_TYPE, this.onReady);
			cur.removeEventListener(PLANS_EVENT_TYPE, this.onMessage);
			cur.close();
		} catch {
			// Ignore close errors.
		}
	}

	private close(): void {
		if (this.retryTimer) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.closeSourceOnly();
		this.activeScope = null;
		this.activeBaseUrl = undefined;
	}
}

export const sharedPlansEventStream = new PlansEventStream();
