// Fork addition (Plans). Hook tests for usePlans and usePlan with a fake EventSource.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { PlansClientContext, type PlansClient } from "../lib/plans/plans-client";
import { PLANS_EVENT_TYPE, PlansEventStream, type EventSourceLike } from "../lib/plans/plans-events";
import { PlansFake } from "../lib/plans/plans-fake";
import { usePlan, usePlans } from "./usePlans";

class MockEventSource implements EventSourceLike {
	closed = false;
	private listeners = new Map<string, Set<EventListener>>();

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

describe("usePlans and usePlan", () => {
	it("loads plans, invalidates live on SSE plans_changed, and closes EventSource on unmount", async () => {
		const fake = new PlansFake();
		const sources: MockEventSource[] = [];
		const stream = new PlansEventStream({
			hasTrustedBase: () => true,
			getBaseUrl: () => "http://127.0.0.1:3001",
			subscribeBaseUrl: () => () => {},
			urlForStream: (_base, scope) => `/api/v1/plans/events?source=${scope}`,
			createEventSource: () => {
				const es = new MockEventSource();
				sources.push(es);
				return es;
			},
		});

		const client: PlansClient = {
			liveEvents: true,
			list: (opts) => fake.list(opts),
			get: (id) => fake.get(id),
			subscribe: (fn, opts) => stream.subscribe(fn, opts),
		};

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={queryClient}>
				<PlansClientContext.Provider value={client}>{children}</PlansClientContext.Provider>
			</QueryClientProvider>
		);

		const { result, unmount } = renderHook(
			() => ({
				list: usePlans(undefined, { enabled: true }),
				detail: usePlan("session.dark-mode-toggle", { enabled: true }),
			}),
			{ wrapper },
		);

		await waitFor(() => {
			expect(result.current.list.data?.length).toBeGreaterThan(0);
			expect(result.current.detail.data?.done).toBe(3);
		});

		// Only one shared EventSource opened across both hooks.
		expect(sources).toHaveLength(1);
		expect(sources[0].closed).toBe(false);

		// Advance fake state and push SSE plans_changed.
		act(() => {
			fake.step("session.dark-mode-toggle");
			sources[0].emit(PLANS_EVENT_TYPE, JSON.stringify({ planId: "session.dark-mode-toggle" }));
		});

		await waitFor(() => {
			expect(result.current.detail.data?.done).toBe(4);
		});

		unmount();
		expect(sources[0].closed).toBe(true);
	});
});
