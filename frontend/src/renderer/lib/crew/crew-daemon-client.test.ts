// Fork addition (Crew): the desktop app's crew client, on stubbed daemon responses.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrewMember } from "../../types/crew";
import { clearJobProjectCacheForTest, daemonCrewClient, jobProjectCacheSizeForTest, rememberJobProject } from "./crew-daemon-client";

const api = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("../api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api-client")>()), apiClient: api }));

const member = (id: string): CrewMember => ({
	id, role: id === "captain" ? "captain" : "member", name: id, look: "violet.conductor", description: "", instructions: "", callWhen: [], access: "reads",
});

beforeEach(() => {
	vi.clearAllMocks();
	clearJobProjectCacheForTest();
});

describe("the daemon's crew client", () => {
	it("sends the crew as it is and reads back what the daemon saved", async () => {
		const crew = [member("captain"), { ...member("docs"), id: "" }];
		api.PUT.mockResolvedValue({ data: { members: [member("captain"), member("docs")] } });
		await expect(daemonCrewClient.saveMembers("mer", crew)).resolves.toEqual([member("captain"), member("docs")]);
		expect(api.PUT).toHaveBeenCalledWith("/api/v1/projects/{id}/crew", { params: { path: { id: "mer" } }, body: { members: crew } });
	});

	it("passes on the daemon's reason when a save is refused", async () => {
		api.PUT.mockResolvedValue({ error: { error: "bad_request", code: "CREW_INVALID", message: "A crew has exactly one Captain, not 2" } });
		await expect(daemonCrewClient.saveMembers("mer", [])).rejects.toThrow("A crew has exactly one Captain, not 2");
	});

	it("bounds jobProjectCache to 256 entries via FIFO eviction", () => {
		for (let i = 0; i < 300; i++) rememberJobProject(`job-${i}`, `proj-${i % 3}`);
		expect(jobProjectCacheSizeForTest()).toBe(256);
	});

	it("resolves an uncached job's project by querying projects in parallel", async () => {
		let inflight = 0;
		let maxInflight = 0;
		api.GET.mockImplementation(async (path: string, opts?: { params?: { path?: { id?: string } } }) => {
			if (path === "/api/v1/projects") return { data: { projects: [{ id: "p1" }, { id: "p2" }, { id: "p3" }] } };
			if (path === "/api/v1/projects/{id}/crew/jobs") {
				inflight++;
				maxInflight = Math.max(maxInflight, inflight);
				await new Promise((r) => setTimeout(r, 15));
				inflight--;
				return { data: { jobs: opts?.params?.path?.id === "p2" ? [{ id: "job-target", projectId: "p2" }] : [] } };
			}
			if (path === "/api/v1/projects/{id}/crew/jobs/{jobId}/room") return { data: { messages: [] } };
			return { data: undefined };
		});

		await daemonCrewClient.jobs!.getRoom("job-target");
		expect(maxInflight).toBe(3);
	});

	it("sends a room post's own ID so a resend is not stored twice", async () => {
		rememberJobProject("job-1", "mer");
		api.POST.mockResolvedValue({ data: { id: "msg-1", jobId: "job-1", sequence: 1, author: { kind: "user" }, kind: "post", text: "Hi", createdAt: "2026-12-10T07:00:00Z" } });
		await daemonCrewClient.jobs!.post("job-1", "Hi", ["qa"], "c1");
		expect(api.POST).toHaveBeenCalledWith("/api/v1/projects/{id}/crew/jobs/{jobId}/room", {
			params: { path: { id: "mer", jobId: "job-1" } },
			body: { text: "Hi", mentions: ["qa"], clientMessageId: "c1" },
		});
	});

	it("sends mentions on createJob and PATCHes renameJob and archiveJob with titleSource/archivedAt mapped", async () => {
		const wireJob = {
			id: "job-1",
			projectId: "mer",
			title: "Editor dark mode",
			titleSource: "pending" as const,
			input: { text: "Editor dark mode", links: [] },
			phase: "planning" as const,
			seats: [],
			tasks: [],
			branch: "crew/editor-dark-mode",
			latestSequence: 1,
			createdAt: "2026-12-10T07:00:00Z",
			updatedAt: "2026-12-10T07:00:00Z",
		};
		api.POST.mockResolvedValue({ data: wireJob });
		const created = await daemonCrewClient.jobs!.createJob("mer", "Editor dark mode", ["qa", "designer"]);
		expect(api.POST).toHaveBeenCalledWith("/api/v1/projects/{id}/crew/jobs", {
			params: { path: { id: "mer" } },
			body: { text: "Editor dark mode", mentions: ["qa", "designer"] },
		});
		expect(created.titleSource).toBe("pending");

		api.PATCH.mockResolvedValueOnce({ data: { ...wireJob, title: "Dark mode", titleSource: "user" } });
		const renamed = await daemonCrewClient.jobs!.renameJob!("job-1", "Dark mode");
		expect(api.PATCH).toHaveBeenCalledWith("/api/v1/projects/{id}/crew/jobs/{jobId}", {
			params: { path: { id: "mer", jobId: "job-1" } },
			body: { title: "Dark mode" },
		});
		expect(renamed.titleSource).toBe("user");

		api.PATCH.mockResolvedValueOnce({ data: { ...wireJob, phase: "done", archivedAt: "2026-12-10T08:00:00Z" } });
		const archived = await daemonCrewClient.jobs!.archiveJob!("job-1", true);
		expect(api.PATCH).toHaveBeenCalledWith("/api/v1/projects/{id}/crew/jobs/{jobId}", {
			params: { path: { id: "mer", jobId: "job-1" } },
			body: { archived: true },
		});
		expect(archived.archivedAt).toBe("2026-12-10T08:00:00Z");
	});
});
