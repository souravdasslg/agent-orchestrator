import { describe, expect, it, vi } from "vitest";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import { crewAvailable, crewSettingsAvailable, whenCrewSettings, whenCrewUi } from "./crew-scope";

const flag = vi.hoisted(() => ({ on: true, settings: true }));
vi.mock("./crew-flag", () => ({ crewUiEnabled: () => flag.on, crewSettingsEnabled: () => flag.settings }));

describe("where crews show", () => {
	it("belongs only to local projects with a repository", () => {
		flag.on = true;
		const local = { id: "notes", name: "Notes" };
		expect(crewAvailable(local)).toBe(true);
		expect(crewAvailable(undefined)).toBe(false);
		expect(crewAvailable({ ...local, id: STANDALONE_WORKSPACE_ID })).toBe(false);
		expect(crewAvailable({ ...local, standaloneAgent: true })).toBe(false);
		expect(crewAvailable({ ...local, hostId: "studio-mac" })).toBe(false);
		expect(crewAvailable({ ...local, kind: CLOUD_PROJECT_KIND })).toBe(false);
		expect(crewAvailable({ ...local, shared: { role: "viewer" } as never })).toBe(false);
	});

	it("shows nowhere, and runs the stand-in hooks, while crews are off", () => {
		flag.on = false;
		expect(crewAvailable({ id: "notes" })).toBe(false);
		expect(whenCrewUi("live", "off")).toBe("off");
		flag.on = true;
		expect(whenCrewUi("live", "off")).toBe("live");
	});

	it("keeps Crew settings in the desktop app, where the room stays off", () => {
		flag.on = false;
		flag.settings = true;
		expect(crewAvailable({ id: "notes" })).toBe(false);
		expect(crewSettingsAvailable({ id: "notes" })).toBe(true);
		expect(crewSettingsAvailable({ id: "notes", hostId: "studio-mac" })).toBe(false);
		expect(whenCrewSettings("live", "off")).toBe("live");
		flag.settings = false;
		expect(crewSettingsAvailable({ id: "notes" })).toBe(false);
		expect(whenCrewSettings("live", "off")).toBe("off");
		flag.on = true;
		flag.settings = true;
	});
});
