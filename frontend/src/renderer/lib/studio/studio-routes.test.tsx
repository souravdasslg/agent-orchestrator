// Fork addition (Crew). The main window's side of the Studio window: docking
// back shows the project's Studio, Open the room opens the job's room, and
// Start a job opens the start screen with Crew on.
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AoStudioBridge, StudioRoomRequest, StudioSessionRequest } from "../../../shared/studio-window";
import { useUiStore } from "../../stores/ui-store";
import { readCrewPref, writeCrewPref } from "../crew/crew-prefs";
import { useStudioWindowRequests } from "./studio-routes";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../crew/crew-flag", () => ({ crewEnabled: () => true }));

function bridge() {
	const heard: {
		docked?: (projectId: string) => void;
		room?: (request: StudioRoomRequest) => void;
		session?: (request: StudioSessionRequest) => void;
	} = {};
	const stops = { docked: vi.fn(), room: vi.fn(), session: vi.fn() };
	window.aoStudio = {
		onDockedBack: vi.fn((listener) => {
			heard.docked = listener;
			return stops.docked;
		}),
		onShowRoom: vi.fn((listener) => {
			heard.room = listener;
			return stops.room;
		}),
		onShowSession: vi.fn((listener) => {
			heard.session = listener;
			return stops.session;
		}),
	} as Partial<AoStudioBridge> as AoStudioBridge;
	return { heard, stops };
}

afterEach(() => {
	delete window.aoStudio;
	navigate.mockReset();
});

describe("the main window's side of the Studio window", () => {
	it("shows the project's Studio when the window docks back", () => {
		const { heard } = bridge();
		renderHook(() => useStudioWindowRequests());
		heard.docked?.("notes");
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/studio", params: { projectId: "notes" } });
	});

	it("opens the job's room, or the project's newest without a job", () => {
		const { heard } = bridge();
		renderHook(() => useStudioWindowRequests());
		heard.room?.({ projectId: "notes", jobId: "job-7" });
		heard.room?.({ projectId: "notes" });
		expect(navigate.mock.calls).toEqual([
			[{ to: "/projects/$projectId/crew", params: { projectId: "notes" }, search: { job: "job-7" } }],
			[{ to: "/projects/$projectId/crew", params: { projectId: "notes" }, search: {} }],
		]);
	});

	it("opens the start screen with Crew on for Start a job", () => {
		const { heard } = bridge();
		const requestNewTask = vi.spyOn(useUiStore.getState(), "requestNewTask").mockImplementation(() => undefined);
		writeCrewPref("ao.crew.sendTo", "agent");
		renderHook(() => useStudioWindowRequests());
		heard.room?.({ projectId: "notes", start: true });
		expect(requestNewTask).toHaveBeenCalledWith("notes");
		expect(readCrewPref("ao.crew.sendTo")).toBe("crew");
		expect(navigate).not.toHaveBeenCalled();
		requestNewTask.mockRestore();
	});

	it("opens a session (and focuses Browser when requested) when the window asks for openSession", () => {
		const { heard } = bridge();
		const openTab = vi.spyOn(useUiStore.getState(), "openInspectorTab").mockImplementation(() => undefined);
		renderHook(() => useStudioWindowRequests());
		heard.session?.({ projectId: "notes", sessionId: "sess-1", tab: "browser" });
		expect(openTab).toHaveBeenCalledWith("sess-1", "browser");
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: "notes", sessionId: "sess-1" } });
		openTab.mockRestore();
	});

	it("stops listening when the shell goes", () => {
		const { stops } = bridge();
		const { unmount } = renderHook(() => useStudioWindowRequests());
		unmount();
		expect(stops.docked).toHaveBeenCalledOnce();
		expect(stops.room).toHaveBeenCalledOnce();
		expect(stops.session).toHaveBeenCalledOnce();
	});
});
