// Fork addition (Plans). Shared single EventSource on /api/v1/plans/events,
// opened only while at least one plan view is mounted and closed on last unmount.

import { eventStreamBaseUrl, getApiBaseUrl } from "../api-client";
import type { PlanChangeEvent, PlanSourceScope } from "./plans-types";

export const PLANS_EVENT_TYPE = "plans_changed";

export interface EventSourceLike {
	addEventListener(type: string, listener: EventListener): void;
	removeEventListener(type: string, listener: EventListener): void;
	close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

export class PlansEventStream {
	private listeners = new Map<(ev: PlanChangeEvent) => void, PlanSourceScope>();
	private source: EventSourceLike | null = null;
	private activeScope: PlanSourceScope | null = null;
	private readonly urlForStream: (scope: PlanSourceScope) => string;
	private readonly createEventSource: EventSourceFactory;

	constructor(urlForStream: (scope: PlanSourceScope) => string, createEventSource?: EventSourceFactory) {
		this.urlForStream = urlForStream;
		this.createEventSource =
			createEventSource ??
			((url: string) => new EventSource(url) as unknown as EventSourceLike);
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
		for (const listener of this.listeners.keys()) {
			listener({ planId });
		}
	};

	subscribe(listener: (ev: PlanChangeEvent) => void, opts?: { source?: PlanSourceScope }): () => void {
		const scope: PlanSourceScope = opts?.source ?? "ao";
		this.listeners.set(listener, scope);
		this.syncConnection();
		return () => {
			this.listeners.delete(listener);
			this.syncConnection();
		};
	}

	subscriberCount(): number {
		return this.listeners.size;
	}

	isOpen(): boolean {
		return this.source !== null;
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
			this.close();
			return;
		}
		if (this.source && this.activeScope === wanted) {
			return;
		}
		this.close();
		this.open(wanted);
	}

	private open(scope: PlanSourceScope): void {
		if (this.source || (typeof EventSource === "undefined" && this.createEventSource === undefined)) {
			return;
		}
		try {
			const url = this.urlForStream(scope);
			const es = this.createEventSource(url);
			es.addEventListener(PLANS_EVENT_TYPE, this.onMessage);
			this.source = es;
			this.activeScope = scope;
		} catch {
			this.source = null;
			this.activeScope = null;
		}
	}

	private close(): void {
		if (!this.source) {
			this.activeScope = null;
			return;
		}
		try {
			this.source.removeEventListener(PLANS_EVENT_TYPE, this.onMessage);
			this.source.close();
		} catch {
			// Ignore close errors.
		}
		this.source = null;
		this.activeScope = null;
	}
}

export function defaultPlansEventsUrl(scope: PlanSourceScope = "ao"): string {
	const base = getApiBaseUrl();
	const streamBase = base ? eventStreamBaseUrl(base) : "";
	return `${streamBase}/api/v1/plans/events?source=${scope}`;
}

export const sharedPlansEventStream = new PlansEventStream(defaultPlansEventsUrl);
