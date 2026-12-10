// Fork addition (Plans). Tests shared single EventSource lifecycle and event dispatch.

import { describe, expect, it } from "vitest";
import { PLANS_EVENT_TYPE, PlansEventStream, type EventSourceLike } from "./plans-events";

class FakeEventSource implements EventSourceLike {
	url: string;
	closed = false;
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
	}

	emit(type: string, data: string): void {
		const ev = { data } as unknown as Event;
		for (const fn of this.listeners.get(type) ?? []) {
			fn(ev);
		}
	}
}

describe("PlansEventStream", () => {
	it("opens one EventSource for multiple subscribers and closes it when the last unsubscribes", () => {
		const created: FakeEventSource[] = [];
		const stream = new PlansEventStream(
			(scope) => `http://127.0.0.1:3001/api/v1/plans/events?source=${scope}`,
			(url) => {
				const es = new FakeEventSource(url);
				created.push(es);
				return es;
			},
		);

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
		const stream = new PlansEventStream(
			(scope) => `http://127.0.0.1:3001/api/v1/plans/events?source=${scope}`,
			(url) => {
				const es = new FakeEventSource(url);
				created.push(es);
				return es;
			},
		);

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
});
