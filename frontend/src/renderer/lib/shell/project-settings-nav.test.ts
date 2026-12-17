// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../../stores/ui-store";
import {
	consumeCrewManageTab,
	consumeProjectSettingsSection,
	registerProjectSettingsNavigator,
	requestCrewManageTab,
	resetProjectSettingsNavForTests,
	subscribeProjectSettingsSection,
} from "./project-settings-nav";

const flagState = vi.hoisted(() => ({ enabled: false }));

vi.mock("./shell-flag", () => ({
	shellEnabled: () => flagState.enabled,
}));

describe("openProjectSettings shell tab routing", () => {
	afterEach(() => {
		flagState.enabled = false;
		resetProjectSettingsNavForTests();
		useUiStore.setState({ settingsModal: null, accountLogin: null });
		window.location.hash = "";
	});

	it("keeps opening the upstream modal when the shell flag is off", () => {
		flagState.enabled = false;
		const navigate = vi.fn();
		const unregister = registerProjectSettingsNavigator(navigate);

		useUiStore.getState().openProjectSettings("ao-demo", { section: "agents" });

		expect(navigate).not.toHaveBeenCalled();
		expect(useUiStore.getState().settingsModal).toEqual({
			scope: "project",
			projectId: "ao-demo",
			section: "agents",
		});
		unregister();
	});

	it("routes to the Project Settings tab and passes the requested section when shell is on", () => {
		flagState.enabled = true;
		const navigate = vi.fn();
		const listener = vi.fn();
		const unregister = registerProjectSettingsNavigator(navigate);
		const unsubscribe = subscribeProjectSettingsSection("ao-demo", listener);

		useUiStore.getState().openProjectSettings("ao-demo", { section: "agents" });

		expect(useUiStore.getState().settingsModal).toBeNull();
		expect(navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/settings",
			params: { projectId: "ao-demo" },
		});
		expect(listener).toHaveBeenCalledWith("agents");
		expect(consumeProjectSettingsSection("ao-demo")).toBe("agents");
		expect(consumeProjectSettingsSection("ao-demo")).toBeUndefined();

		useUiStore.getState().openProjectSettings("ao-demo", { section: "instructions" });
		expect(consumeProjectSettingsSection("ao-demo")).toBe("agents");

		useUiStore.getState().openProjectSettings("ao-demo", { section: "scripts" });
		expect(consumeProjectSettingsSection("ao-demo")).toBe("scripts");

		useUiStore.getState().openProjectSettings("ao-demo", { section: "environment" });
		expect(consumeProjectSettingsSection("ao-demo")).toBe("environment");

		unsubscribe();
		unregister();
	});

	it("routes section 'crew' directly to the project's Crew tab when shell is on", () => {
		flagState.enabled = true;
		const navigate = vi.fn();
		const unregister = registerProjectSettingsNavigator(navigate);

		useUiStore.getState().openProjectSettings("ao-demo", { section: "crew" });

		expect(useUiStore.getState().settingsModal).toBeNull();
		expect(navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: "ao-demo" },
		});
		unregister();
	});

	it("falls back to hash navigation when no navigator is registered yet and preserves remote-host modal", () => {
		flagState.enabled = true;
		useUiStore.getState().openProjectSettings("ao-demo", { section: "environment" });
		expect(window.location.hash).toBe("#/projects/ao-demo/settings");
		expect(consumeProjectSettingsSection("ao-demo")).toBe("environment");

		useUiStore.getState().openProjectSettings("remote-proj", { hostId: "box-a", section: "agents" });
		expect(useUiStore.getState().settingsModal).toEqual({
			scope: "project",
			projectId: "remote-proj",
			hostId: "box-a",
			section: "agents",
		});

		requestCrewManageTab("ao-demo", "rules");
		expect(consumeCrewManageTab("ao-demo")).toBe("rules");
		expect(consumeCrewManageTab("ao-demo")).toBeUndefined();
	});
});
