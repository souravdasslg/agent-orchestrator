import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import { crewAvailable, whenCrew } from "./crew-scope";

const app = vi.hoisted(() => ({ crews: true, servesJobs: true }));
vi.mock("./crew-flag", () => ({ crewEnabled: () => app.crews }));
vi.mock("./crew-client", () => ({ appCrewClient: { get servesJobs() { return app.servesJobs; } } }));

beforeEach(() => {
	app.crews = true;
	app.servesJobs = true;
});

describe("where crews show", () => {
	it("belongs only to local projects with a repository", () => {
		const local = { id: "notes", name: "Notes" };
		expect(crewAvailable(local, "jobs")).toBe(true);
		expect(crewAvailable(undefined, "jobs")).toBe(false);
		expect(crewAvailable({ ...local, id: STANDALONE_WORKSPACE_ID }, "jobs")).toBe(false);
		expect(crewAvailable({ ...local, standaloneAgent: true }, "settings")).toBe(false);
		expect(crewAvailable({ ...local, hostId: "studio-mac" }, "settings")).toBe(false);
		expect(crewAvailable({ ...local, kind: CLOUD_PROJECT_KIND }, "jobs")).toBe(false);
		expect(crewAvailable({ ...local, shared: { role: "viewer" } as never }, "jobs")).toBe(false);
	});

	it("shows nowhere, and runs the stand-in hooks, while crews are off", () => {
		app.crews = false;
		expect(crewAvailable({ id: "notes" }, "jobs")).toBe(false);
		expect(crewAvailable({ id: "notes" }, "settings")).toBe(false);
		expect(whenCrew("jobs", "live", "off")).toBe("off");
		expect(whenCrew("settings", "live", "off")).toBe("off");
		app.crews = true;
		expect(whenCrew("jobs", "live", "off")).toBe("live");
	});

	it("shows settings but no jobs when the app's engine doesn't run them, as in the desktop app today", () => {
		app.servesJobs = false;
		expect(crewAvailable({ id: "notes" }, "settings")).toBe(true);
		expect(crewAvailable({ id: "notes" }, "jobs")).toBe(false);
		expect(whenCrew("settings", "live", "off")).toBe("live");
		expect(whenCrew("jobs", "live", "off")).toBe("off");
	});
});
