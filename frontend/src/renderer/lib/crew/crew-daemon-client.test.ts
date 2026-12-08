// Fork addition (Crew): the desktop app's crew client, on stubbed daemon responses.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrewMember } from "../../types/crew";
import { daemonCrewClient } from "./crew-daemon-client";

const api = vi.hoisted(() => ({ PUT: vi.fn() }));
vi.mock("../api-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api-client")>()), apiClient: api }));

const member = (id: string): CrewMember => ({
	id, role: id === "captain" ? "captain" : "member", name: id, look: "violet.conductor", description: "", instructions: "", callWhen: [], access: "reads",
});

beforeEach(() => vi.clearAllMocks());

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
});
