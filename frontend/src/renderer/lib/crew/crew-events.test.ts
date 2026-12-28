// @vitest-environment node
// Fork addition (Crew): tests for live SSE `crew_updated` cache invalidation.

import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { handleCrewEvent, handleCrewSessionUpdated, invalidateAllCrewCaches } from "./crew-events";

function mockQueryClient(cachedJobs: Array<[readonly unknown[], unknown]> = []) {
	const invalidateQueries = vi.fn().mockResolvedValue(undefined);
	const getQueriesData = vi.fn().mockReturnValue(cachedJobs);
	return { client: { invalidateQueries, getQueriesData, isFetching: () => 0 } as unknown as QueryClient, invalidateQueries };
}

/** Matches `cdc.Event` JSON marshalled by `httpd/events.go:writeSSEEvent`. */
function sseFrame(projectId: string, payload: Record<string, unknown>, seq = 1): Event {
	return {
		data: JSON.stringify({
			seq,
			projectId,
			type: "crew_updated",
			payload,
			createdAt: "2026-12-09T10:00:00Z",
		}),
	} as unknown as Event;
}

describe("crew-events", () => {
	it("invalidates targeted job, room, and status keys for a real cdc.Event message frame", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, sseFrame("mer", { kind: "message", jobId: "job-1", sequence: 2 }, 10));
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "room", "job-1"] });
		expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ["crew"] });
	});

	it("invalidates members key for a real members trigger frame without invalidating jobs", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, sseFrame("mer", { kind: "members" }, 11));
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "members", "mer"] });
		expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
	});

	it("invalidates records key for a real record trigger frame without invalidating jobs", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, sseFrame("mer", { kind: "record", recordKind: "decision", recordId: "rec-1" }, 12));
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "records", "mer"] });
		expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
	});

	it("invalidates profile key for profile/context events and memory key for memory events", () => {
		const profileMock = mockQueryClient();
		handleCrewEvent(profileMock.client, sseFrame("mer", { kind: "profile" }, 13));
		expect(profileMock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "profile", "mer"] });

		const contextMock = mockQueryClient();
		handleCrewEvent(contextMock.client, sseFrame("mer", { kind: "context" }, 14));
		expect(contextMock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "profile", "mer"] });

		const memoryMock = mockQueryClient();
		handleCrewEvent(memoryMock.client, sseFrame("mer", { kind: "memory", noteId: "mem-1" }, 15));
		expect(memoryMock.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "memory", "mer"] });
	});

	it("coalesces rapid bursts within 150ms and ignores conversation-only session updates", () => {
		vi.useFakeTimers();
		try {
			const { client, invalidateQueries } = mockQueryClient([
				[["crew", "jobs", "mer"], [{ id: "job-1", projectId: "mer", seats: [{ memberId: "builder", sessionId: "mer-seat-2" }] }]],
			]);
			// Conversation-only and id-only session_updated payloads must not trigger refetches.
			handleCrewSessionUpdated(client, { data: JSON.stringify({ type: "session_updated", sessionId: "mer-seat-2", payload: { conversationId: "conv-1" } }) } as unknown as Event);
			handleCrewSessionUpdated(client, { data: JSON.stringify({ type: "session_updated", sessionId: "mer-seat-2", payload: { id: "mer-seat-2" } }) } as unknown as Event);
			expect(invalidateQueries).not.toHaveBeenCalled();

			// Burst of 5 task events: leading event fires immediately, next 4 coalesce into one trailing flush.
			handleCrewEvent(client, sseFrame("mer", { kind: "task", jobId: "job-1" }, 20));
			expect(invalidateQueries).toHaveBeenCalledTimes(3);
			invalidateQueries.mockClear();

			for (let seq = 21; seq <= 24; seq++) {
				handleCrewEvent(client, sseFrame("mer", { kind: "task", jobId: "job-1" }, seq));
			}
			expect(invalidateQueries).not.toHaveBeenCalled();
			vi.advanceTimersByTime(150);
			expect(invalidateQueries).toHaveBeenCalledTimes(3);
		} finally {
			vi.useRealTimers();
		}
	});

	it("lets a slow read finish under a steady stream of events, and always reads once more after the last one", async () => {
		vi.useFakeTimers();
		try {
			const client = new QueryClient();
			let latest = 0;
			let reading = 0;
			let mostAtOnce = 0;
			const read = async () => {
				const seen = latest;
				mostAtOnce = Math.max(mostAtOnce, ++reading);
				await new Promise((done) => setTimeout(done, 400));
				reading--;
				return seen;
			};
			const observer = new QueryObserver(client, { queryKey: ["crew", "jobs", "mer"], queryFn: read });
			const unsubscribe = observer.subscribe(() => {});
			await vi.advanceTimersByTimeAsync(500);
			while (latest < 20) {
				latest++;
				handleCrewEvent(client, sseFrame("mer", { kind: "task", jobId: "job-1" }, latest));
				await vi.advanceTimersByTimeAsync(100);
			}
			expect(observer.getCurrentResult().data).toBeGreaterThan(10);
			await vi.advanceTimersByTimeAsync(1_000);
			expect(observer.getCurrentResult().data).toBe(20);
			expect(mostAtOnce).toBe(1);
			unsubscribe();
			client.clear();
		} finally {
			vi.useRealTimers();
		}
	});

	it("reads at once on an event while a failed read waits to try again", async () => {
		vi.useFakeTimers();
		try {
			const client = new QueryClient();
			const read = vi.fn().mockResolvedValueOnce("old").mockRejectedValueOnce(new Error("down")).mockResolvedValue("new");
			const observer = new QueryObserver(client, { queryKey: ["crew", "jobs", "mer"], queryFn: read, retry: 3, retryDelay: 60_000 });
			const unsubscribe = observer.subscribe(() => {});
			await vi.advanceTimersByTimeAsync(10);
			void observer.refetch();
			await vi.advanceTimersByTimeAsync(10);
			handleCrewEvent(client, sseFrame("mer", { kind: "task", jobId: "job-1" }));
			await vi.advanceTimersByTimeAsync(10);
			expect(observer.getCurrentResult().data).toBe("new");
			unsubscribe();
			client.clear();
		} finally {
			vi.useRealTimers();
		}
	});

	it("gives up on a read that never answers and reads again", async () => {
		vi.useFakeTimers();
		try {
			const client = new QueryClient();
			const read = vi.fn().mockResolvedValueOnce("old").mockReturnValueOnce(new Promise(() => {})).mockResolvedValue("new");
			const observer = new QueryObserver(client, { queryKey: ["crew", "jobs", "mer"], queryFn: read });
			const unsubscribe = observer.subscribe(() => {});
			await vi.advanceTimersByTimeAsync(10);
			void observer.refetch();
			handleCrewEvent(client, sseFrame("mer", { kind: "task", jobId: "job-1" }));
			await vi.advanceTimersByTimeAsync(5_000);
			expect(read).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(6_000);
			expect(observer.getCurrentResult().data).toBe("new");
			unsubscribe();
			client.clear();
		} finally {
			vi.useRealTimers();
		}
	});

	it("falls back to invalidating all crew caches on malformed payload or reconnect", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, { data: "{not json" } as unknown as Event);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew"] });

		invalidateQueries.mockClear();
		invalidateAllCrewCaches(client);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew"] });
	});

	it("refreshes a project's crew jobs when session_updated names a listed job's seat session", () => {
		const { client, invalidateQueries } = mockQueryClient([
			[["crew", "jobs", "mer"], [{ id: "job-1", projectId: "mer", seats: [{ memberId: "builder", sessionId: "mer-seat-2" }] }]],
			[["crew", "jobs", "other"], [{ id: "job-2", projectId: "other", seats: [{ memberId: "captain", sessionId: "other-1" }] }]],
		]);
		handleCrewSessionUpdated(client, { data: JSON.stringify({ type: "session_updated", sessionId: "mer-seat-2" }) } as unknown as Event);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
		expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "other"] });

		invalidateQueries.mockClear();
		handleCrewSessionUpdated(client, { data: JSON.stringify({ type: "session_updated", sessionId: "unrelated-session" }) } as unknown as Event);
		expect(invalidateQueries).not.toHaveBeenCalled();
	});

	it("deduplicates invalidations when multiple cached job queries match the same project", () => {
		const { client, invalidateQueries } = mockQueryClient([
			[["crew", "jobs", "mer", "active"], [{ id: "job-1", projectId: "mer", seats: [{ memberId: "builder", sessionId: "mer-seat-2" }] }]],
			[["crew", "jobs", "mer", "all"], [{ id: "job-1", projectId: "mer", seats: [{ memberId: "builder", sessionId: "mer-seat-2" }] }]],
		]);
		handleCrewSessionUpdated(client, { data: JSON.stringify({ type: "session_updated", sessionId: "mer-seat-2" }) } as unknown as Event);
		expect(invalidateQueries).toHaveBeenCalledTimes(2);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
	});
});
