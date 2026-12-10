// Fork addition (Plans). Tests shared single EventSource lifecycle, scope switching,
// trusted base-URL wait/reopen, ready refetch, and backoff reconnect.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	EVENTSOURCE_CLOSED,
	PLANS_EVENT_TYPE,
	PLANS_READY_EVENT_TYPE,
	PlansEventStream,
	type EventSourceLike,
} from "./plans-events";

class FakeEventSource implements EventSourceLike {
	url: string;
	closed = false;
	readyState = 1;
	onerror: ((ev: Event) => unknown) | null = null;
	private listeners = new Map<string, Set<EventListener>>();

	constructor(url: string) {
		this.url = url;
	}

	addEventListener(type: string, listener: EventListener): void {
		if (!this.listeners.has(type)) this.listeners.set(type, new Set());
		this.listeners.get(type)?.add(listener);
	}

	removeEventListener(type: string, listener: EventListener): void {
		this.listeners.get(type)?.delete(listener);
	}

	close(): void {
		this.closed = true;
		this.readyState = EVENTSOURCE_CLOSED;
	}

	emit(type: string, data: string): void {
		const ev = { data } as unknown as Event;
		for (const fn of this.listeners.get(type) ?? []) {
			fn(ev);
		}
	}

	triggerCloseError(): void {
		this.readyState = EVENTSOURCE_CLOSED;
		this.onerror?.({} as Event);
	}
}

describe("PlansEventStream", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("opens one EventSource for multiple subscribers and closes it when the last unsubscribes", () => {
		const created: FakeEventSource[] = [];
		const stream = new PlansEventStream({
			hasTrustedBase: () => true,
			getBaseUrl: () => "http://127.0.0.1:3001",
			subscribeBaseUrl: () => () => {},
			urlForStream: (base, scope) => `${base}/api/v1/plans/events?source=${scope}`,
			createEventSource: (url) => {
				const es = new FakeEventSource(url);
				created.push(es);
				return es;
			},
		});

		const a: string[] = [];
		const b: string[] = [];
		const unsubA = stream.subscribe((ev) => a.push(ev.planId), { source: "ao" });
		const unsubB = stream.subscribe((ev) => b.push(ev.planId), { source: "ao" });

		expect(created).toHaveLength(1);
		expect(created[0].url).toBe("http://127.0.0.1:3001/api/v1/plans/events?source=ao");
		expect(stream.isOpen()).toBe(true);

		created[0].emit(PLANS_EVENT_TYPE, JSON.stringify({ planId: "session.abc" }));
		expect(a).toEqual(["session.abc"]);
		expect(b).toEqual(["session.abc"]);

		// Malformed JSON triggers broad invalidation (empty planId) without throwing.
		created[0].emit(PLANS_EVENT_TYPE, "{bad");
		expect(a).toEqual(["session.abc", ""]);

		unsubA();
		expect(created[0].closed).toBe(false);
		unsubB();
		expect(created[0].closed).toBe(true);
		expect(stream.isOpen()).toBe(false);
	});

	it("upgrades to source=all only while an all-plans view is subscribed, then downgrades back to ao", () => {
		const created: FakeEventSource[] = [];
		const stream = new PlansEventStream({
			hasTrustedBase: () => true,
			getBaseUrl: () => "http://127.0.0.1:3001",
			subscribeBaseUrl: () => () => {},
			urlForStream: (base, scope) => `${base}/api/v1/plans/events?source=${scope}`,
			createEventSource: (url) => {
				const es = new FakeEventSource(url);
				created.push(es);
				return es;
			},
		});

		const unsubSidebar = stream.subscribe(() => {}, { source: "ao" });
		expect(created).toHaveLength(1);
		expect(created[0].url).toBe("http://127.0.0.1:3001/api/v1/plans/events?source=ao");

		const unsubPlansPage = stream.subscribe(() => {}, { source: "all" });
		expect(created).toHaveLength(2);
		expect(created[0].closed).toBe(true);
		expect(created[1].url).toBe("http://127.0.0.1:3001/api/v1/plans/events?source=all");

		unsubPlansPage();
		expect(created).toHaveLength(3);
		expect(created[1].closed).toBe(true);
		expect(created[2].url).toBe("http://127.0.0.1:3001/api/v1/plans/events?source=ao");

		unsubSidebar();
		expect(created[2].closed).toBe(true);
		expect(stream.isOpen()).toBe(false);
	});

	it("waits for a trusted API base, reopens on base change, refetches on ready, and reconnects with backoff", () => {
		vi.useFakeTimers();
		let trusted = false;
		let baseUrl = "http://127.0.0.1:3001";
		const baseListeners = new Set<() => void>();
		const created: FakeEventSource[] = [];
		const delays: number[] = [];

		const stream = new PlansEventStream({
			hasTrustedBase: () => trusted,
			getBaseUrl: () => baseUrl,
			subscribeBaseUrl: (fn) => {
				baseListeners.add(fn);
				return () => baseListeners.delete(fn);
			},
			urlForStream: (base, scope) => `${base}/api/v1/plans/events?source=${scope}`,
			createEventSource: (url) => {
				const es = new FakeEventSource(url);
				created.push(es);
				return es;
			},
			retryDelayMs: (failures) => {
				const ms = failures * 500;
				delays.push(ms);
				return ms;
			},
		});

		const received: string[] = [];
		const unsub = stream.subscribe((ev) => received.push(ev.planId), { source: "all" });

		// Untrusted base URL: must NOT open yet.
		expect(created).toHaveLength(0);

		// Base becomes trusted: opens stream.
		trusted = true;
		for (const fn of baseListeners) fn();
		expect(created).toHaveLength(1);
		expect(created[0].url).toBe("http://127.0.0.1:3001/api/v1/plans/events?source=all");

		// Ready event triggers broad refetch (empty planId).
		created[0].emit(PLANS_READY_EVENT_TYPE, "{}");
		expect(received).toEqual([""]);
		expect(stream.isConnected()).toBe(true);

		// Stream closes with error -> retries with backoff, then refetches on ready again.
		created[0].triggerCloseError();
		expect(created[0].closed).toBe(true);
		expect(stream.isConnected()).toBe(false);
		expect(delays).toEqual([500]);

		vi.advanceTimersByTime(500);
		expect(created).toHaveLength(2);
		created[1].emit(PLANS_READY_EVENT_TYPE, "{}");
		expect(received).toEqual(["", ""]);

		// Daemon address changes -> closes old stream and reopens at new URL.
		baseUrl = "http://127.0.0.1:4002";
		for (const fn of baseListeners) fn();
		expect(created[1].closed).toBe(true);
		expect(created).toHaveLength(3);
		expect(created[2].url).toBe("http://127.0.0.1:4002/api/v1/plans/events?source=all");

		unsub();
		expect(created[2].closed).toBe(true);
	});
});
