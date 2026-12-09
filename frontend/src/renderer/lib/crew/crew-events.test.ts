// @vitest-environment node
// Fork addition (Crew): tests for live SSE `crew_updated` cache invalidation.

import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { handleCrewEvent, invalidateAllCrewCaches } from "./crew-events";

function mockQueryClient() {
	const invalidateQueries = vi.fn().mockResolvedValue(undefined);
	return { client: { invalidateQueries } as unknown as QueryClient, invalidateQueries };
}

describe("crew-events", () => {
	it("invalidates targeted job, room, and status keys for a room/job event", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, { data: JSON.stringify({ payload: { projectId: "mer", jobId: "job-1", kind: "message" } }) } as unknown as Event);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "room", "job-1"] });
	});

	it("invalidates records key for a record event without invalidating jobs", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, { data: JSON.stringify({ payload: { projectId: "mer", kind: "record" } }) } as unknown as Event);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "status", "mer"] });
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew", "records", "mer"] });
		expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ["crew", "jobs", "mer"] });
	});

	it("falls back to invalidating all crew caches on malformed payload or reconnect", () => {
		const { client, invalidateQueries } = mockQueryClient();
		handleCrewEvent(client, { data: "{not json" } as unknown as Event);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew"] });

		invalidateQueries.mockClear();
		invalidateAllCrewCaches(client);
		expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["crew"] });
	});
});
