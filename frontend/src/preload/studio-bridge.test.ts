// @vitest-environment node
// Fork addition (Crew). window.aoStudio's wiring to the main process.
import { describe, expect, it, vi } from "vitest";
import {
	STUDIO_CHANGED_CHANNEL,
	STUDIO_DOCK_BACK_CHANNEL,
	STUDIO_DOCKED_BACK_CHANNEL,
	STUDIO_FOCUS_CHANNEL,
	STUDIO_OPEN_ROOM_CHANNEL,
	STUDIO_OPEN_SESSION_CHANNEL,
	STUDIO_POP_OUT_CHANNEL,
	STUDIO_SET_KEEP_ON_TOP_CHANNEL,
	STUDIO_SHOW_ROOM_CHANNEL,
	STUDIO_SHOW_SESSION_CHANNEL,
	STUDIO_STATE_CHANNEL,
	type AoStudioBridge,
} from "../shared/studio-window";

const electron = vi.hoisted(() => ({
	exposeInMainWorld: vi.fn(),
	invoke: vi.fn((..._args: unknown[]) => Promise.resolve(undefined as unknown)),
	on: vi.fn(),
	off: vi.fn(),
}));
vi.mock("electron", () => ({
	contextBridge: { exposeInMainWorld: electron.exposeInMainWorld },
	ipcRenderer: { invoke: electron.invoke, on: electron.on, off: electron.off },
}));

await import("./studio-bridge");

// Read once, right after the import: the runner may clear mock calls between tests.
const exposed = electron.exposeInMainWorld.mock.calls.find(([key]) => key === "aoStudio")?.[1] as AoStudioBridge | undefined;
const bridge = (): AoStudioBridge => {
	if (!exposed) throw new Error("window.aoStudio was not exposed");
	return exposed;
};

describe("window.aoStudio", () => {
	it("asks main over the Studio channels", async () => {
		electron.invoke.mockResolvedValueOnce({ projectId: "proj-1", keepOnTop: true });
		await expect(bridge().state()).resolves.toEqual({ projectId: "proj-1", keepOnTop: true });
		await bridge().popOut("proj-1");
		await bridge().dockBack();
		await bridge().focus();
		await bridge().setKeepOnTop(false);
		await bridge().openRoom({ projectId: "proj-1", jobId: "job-7" });
		await bridge().openSession({ projectId: "proj-1", sessionId: "sess-1", tab: "browser" });
		expect(electron.invoke.mock.calls).toEqual([
			[STUDIO_STATE_CHANNEL],
			[STUDIO_POP_OUT_CHANNEL, "proj-1"],
			[STUDIO_DOCK_BACK_CHANNEL],
			[STUDIO_FOCUS_CHANNEL],
			[STUDIO_SET_KEEP_ON_TOP_CHANNEL, false],
			[STUDIO_OPEN_ROOM_CHANNEL, { projectId: "proj-1", jobId: "job-7" }],
			[STUDIO_OPEN_SESSION_CHANNEL, { projectId: "proj-1", sessionId: "sess-1", tab: "browser" }],
		]);
	});

	it("hands listeners the value, not the IPC event, and unsubscribes the same listener", () => {
		for (const [subscribe, channel, value] of [
			[(listener: (value: unknown) => void) => bridge().onChange(listener), STUDIO_CHANGED_CHANNEL, { projectId: null, keepOnTop: false }],
			[(listener: (value: unknown) => void) => bridge().onDockedBack(listener), STUDIO_DOCKED_BACK_CHANNEL, "proj-1"],
			[(listener: (value: unknown) => void) => bridge().onShowRoom(listener), STUDIO_SHOW_ROOM_CHANNEL, { projectId: "proj-1", jobId: "job-7" }],
			[(listener: (value: unknown) => void) => bridge().onShowSession(listener), STUDIO_SHOW_SESSION_CHANNEL, { projectId: "proj-1", sessionId: "sess-1" }],
		] as const) {
			electron.on.mockClear();
			electron.off.mockClear();
			const listener = vi.fn();
			const unsubscribe = subscribe(listener);
			expect(electron.on).toHaveBeenCalledOnce();
			const [onChannel, wrapped] = electron.on.mock.calls[0];
			expect(onChannel).toBe(channel);
			wrapped({ sender: {} }, value);
			expect(listener).toHaveBeenCalledWith(value);
			unsubscribe();
			expect(electron.off).toHaveBeenCalledWith(channel, wrapped);
		}
	});
});
