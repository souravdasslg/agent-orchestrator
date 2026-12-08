// Fork addition (Crew): the desktop app's crew client, on stubbed daemon responses.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrewMember } from "../../types/crew";
import { daemonCrewClient, memberToDaemon } from "./crew-daemon-client";

const api = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock("../api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api-client")>()), apiClient: api }));

const daemonMember = (id: string, extra: Record<string, unknown> = {}) => ({
	id, role: id === "captain" ? "captain" : "member", name: id, look: "violet.conductor", description: "", instructions: "",
	callWhen: [], access: "reads", harness: "", model: "", importedFrom: "", ...extra,
});

beforeEach(() => vi.clearAllMocks());

describe("the daemon's crew client", () => {
	it("reads the crew in order, with each member's project and place", async () => {
		api.GET.mockResolvedValue({ data: { members: [daemonMember("captain"), daemonMember("qa", { harness: "codex" })] } });
		const crew = await daemonCrewClient.listMembers("mer");
		expect(api.GET).toHaveBeenCalledWith("/api/v1/projects/{id}/crew", { params: { path: { id: "mer" } } });
		expect(crew.map((member) => [member.id, member.projectId, member.position])).toEqual([["captain", "mer", 0], ["qa", "mer", 1]]);
		expect(crew[1].harness).toBe("codex");
	});

	it("sends a member without where the screens keep it, and reads back the daemon's answer", async () => {
		const member: CrewMember = {
			id: "docs", projectId: "mer", position: 4, name: "Docs", role: "member", look: "blue.tuner", description: "Keeps docs true",
			instructions: "Edit docs only.", callWhen: ["docs"], access: "writes", harness: "codex", model: "", importedFrom: ".claude/agents/docs.md",
		};
		expect(memberToDaemon(member)).toEqual({
			id: "docs", role: "member", name: "Docs", look: "blue.tuner", description: "Keeps docs true",
			instructions: "Edit docs only.", callWhen: ["docs"], access: "writes", harness: "codex", model: "", importedFrom: ".claude/agents/docs.md",
		});
		api.PUT.mockResolvedValue({ data: { members: [daemonMember("captain"), daemonMember("docs", { harness: "codex" })] } });
		const saved = await daemonCrewClient.saveMembers("mer", [member]);
		expect(api.PUT).toHaveBeenCalledWith("/api/v1/projects/{id}/crew", { params: { path: { id: "mer" } }, body: { members: [memberToDaemon(member)] } });
		expect(saved[1]).toMatchObject({ id: "docs", projectId: "mer", harness: "codex", position: 1 });
	});

	it("passes on the daemon's reason when a save is refused", async () => {
		api.PUT.mockResolvedValue({ error: { error: "bad_request", code: "CREW_INVALID", message: "A crew has exactly one Captain, not 2" } });
		await expect(daemonCrewClient.saveMembers("mer", [])).rejects.toThrow("A crew has exactly one Captain, not 2");
	});

	it("lists the project's agent files", async () => {
		const files = [{ path: ".claude/agents/qa.md", name: "qa-checker", description: "Runs the tests", instructions: "Run every test." }];
		api.GET.mockResolvedValue({ data: { files } });
		await expect(daemonCrewClient.listAgentFiles("mer")).resolves.toEqual(files);
		expect(api.GET).toHaveBeenCalledWith("/api/v1/projects/{id}/crew/importable", { params: { path: { id: "mer" } } });
	});

	it("refuses jobs and the room, which the daemon doesn't serve yet", async () => {
		await expect(daemonCrewClient.listJobs("mer")).rejects.toMatchObject({ code: "CREW_JOBS_NOT_SERVED" });
		await expect(daemonCrewClient.createJob("mer", "Fix it")).rejects.toMatchObject({ code: "CREW_JOBS_NOT_SERVED" });
		expect(api.GET).not.toHaveBeenCalled();
	});
});
