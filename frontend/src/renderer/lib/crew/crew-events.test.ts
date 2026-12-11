// @vitest-environment node
// Fork addition (Crew): tests for live SSE `crew_updated` cache invalidation.

import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { handleCrewEvent, handleCrewSessionUpdated, invalidateAllCrewCaches } from "./crew-events";

function mockQueryClient(cachedJobs: Array<[readonly unknown[], unknown]> = []) {
	const invalidateQueries = vi.fn().mockResolvedValue(undefined);
	const getQueriesData = vi.fn().mockReturnValue(cachedJobs);
	return { client: { invalidateQueries, getQueriesData } as unknown as QueryClient, invalidateQueries };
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
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, sseFrame("mer", { kind: "profile" }, 13));
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "profile", "mer"] });
		invalidateQueries.mockClear();

		handleCrewEvent(client, sseFrame("mer", { kind: "context" }, 14));
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "profile", "mer"] });
		invalidateQueries.mockClear();

		handleCrewEvent(client, sseFrame("mer", { kind: "memory", noteId: "mem-1" }, 15));
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "memory", "mer"] });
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
