import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import { crewAvailable, whenCrew } from "./crew-scope";

const app = vi.hoisted(() => ({ crews: true }));
vi.mock("./crew-flag", () => ({ crewEnabled: () => app.crews }));

beforeEach(() => {
	app.crews = true;
});

describe("where crews show", () => {
	it("belongs only to local projects with a repository", () => {
		const local = { id: "notes", name: "Notes" };
		expect(crewAvailable(local)).toBe(true);
		expect(crewAvailable(undefined)).toBe(false);
		expect(crewAvailable({ ...local, id: STANDALONE_WORKSPACE_ID })).toBe(false);
		expect(crewAvailable({ ...local, standaloneAgent: true })).toBe(false);
		expect(crewAvailable({ ...local, hostId: "studio-mac" })).toBe(false);
		expect(crewAvailable({ ...local, kind: CLOUD_PROJECT_KIND })).toBe(false);
		expect(crewAvailable({ ...local, shared: { role: "viewer" } as never })).toBe(false);
	});

	it("runs the stand-in hooks while crews are off", () => {
		app.crews = false;
		expect(whenCrew("live", "off")).toBe("off");
		app.crews = true;
		expect(whenCrew("live", "off")).toBe("live");
	});
});
