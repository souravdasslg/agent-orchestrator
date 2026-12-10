// Fork addition (Plans). Shared single EventSource on /api/v1/plans/events,
// opened only while at least one plan view is mounted and closed on last unmount.

import { eventStreamBaseUrl, getApiBaseUrl } from "../api-client";
import type { PlanChangeEvent } from "./plans-types";

export const PLANS_EVENT_TYPE = "plans_changed";

export interface EventSourceLike {
	addEventListener(type: string, listener: EventListener): void;
	removeEventListener(type: string, listener: EventListener): void;
	close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

export class PlansEventStream {
	private listeners = new Set<(ev: PlanChangeEvent) => void>();
	private source: EventSourceLike | null = null;
	private readonly urlForStream: () => string;
	private readonly createEventSource: EventSourceFactory;

	constructor(urlForStream: () => string, createEventSource?: EventSourceFactory) {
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
		for (const listener of this.listeners) {
			listener({ planId });
		}
	};

	subscribe(listener: (ev: PlanChangeEvent) => void): () => void {
		this.listeners.add(listener);
		if (this.listeners.size === 1) {
			this.open();
		}
		return () => {
			this.listeners.delete(listener);
			if (this.listeners.size === 0) {
				this.close();
			}
		};
	}

	subscriberCount(): number {
		return this.listeners.size;
	}

	isOpen(): boolean {
		return this.source !== null;
	}

	private open(): void {
		if (this.source || typeof EventSource === "undefined" && this.createEventSource === undefined) {
			return;
		}
		try {
			const url = this.urlForStream();
			const es = this.createEventSource(url);
			es.addEventListener(PLANS_EVENT_TYPE, this.onMessage);
			this.source = es;
		} catch {
			this.source = null;
		}
	}

	private close(): void {
		if (!this.source) return;
		try {
			this.source.removeEventListener(PLANS_EVENT_TYPE, this.onMessage);
			this.source.close();
		} catch {
			// Ignore close errors.
		}
		this.source = null;
	}
}

export function defaultPlansEventsUrl(): string {
	const base = getApiBaseUrl();
	const streamBase = base ? eventStreamBaseUrl(base) : "";
	return `${streamBase}/api/v1/plans/events`;
}

export const sharedPlansEventStream = new PlansEventStream(defaultPlansEventsUrl);
