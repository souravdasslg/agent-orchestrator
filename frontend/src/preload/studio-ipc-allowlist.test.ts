// @vitest-environment node
// Fork addition (Crew): tests for the popped-out Studio window's explicit IPC allowlist.
// Every allowed invoke/listen channel is verified, and disallowed main-window-only
// channels are verified to reject/throw without ever reaching ipcRenderer.

import { describe, expect, it, vi } from "vitest";
import { CREW_APPROVAL_SECRET_CHANNEL } from "../shared/crew-approval";
import {
	STUDIO_CHANGED_CHANNEL,
	STUDIO_DOCKED_BACK_CHANNEL,
	STUDIO_SHOW_ROOM_CHANNEL,
	STUDIO_SHOW_SESSION_CHANNEL,
} from "../shared/studio-window";
import {
	STUDIO_POPOUT_INVOKE_ALLOWLIST,
	STUDIO_POPOUT_LISTEN_ALLOWLIST,
	createStudioBridge,
	createStudioIpcGuard,
	createStudioWindowAoBridge,
	isStudioPopoutInvokeAllowed,
	isStudioPopoutListenAllowed,
} from "./studio-ipc-allowlist";

function makeFakeIpc() {
	return {
		invoke: vi.fn((..._args: unknown[]) => Promise.resolve("ok")),
		on: vi.fn(),
		off: vi.fn(),
	};
}

describe("Studio pop-out IPC allowlist", () => {
	it.each(STUDIO_POPOUT_INVOKE_ALLOWLIST)("allows invoke channel %s", async (channel) => {
		const raw = makeFakeIpc();
		const guard = createStudioIpcGuard(raw);
		expect(isStudioPopoutInvokeAllowed(channel)).toBe(true);
		await expect(guard.invoke(channel, "payload")).resolves.toBe("ok");
		expect(raw.invoke).toHaveBeenCalledWith(channel, "payload");
	});

	it.each(STUDIO_POPOUT_LISTEN_ALLOWLIST)("allows listen channel %s", (channel) => {
		const raw = makeFakeIpc();
		const guard = createStudioIpcGuard(raw);
		expect(isStudioPopoutListenAllowed(channel)).toBe(true);
		const listener = vi.fn();
		guard.on(channel, listener);
		guard.off(channel, listener);
		expect(raw.on).toHaveBeenCalledWith(channel, listener);
		expect(raw.off).toHaveBeenCalledWith(channel, listener);
	});

	it("blocks main-window-only invoke and listen channels so nothing else gets through", async () => {
		const raw = makeFakeIpc();
		const guard = createStudioIpcGuard(raw);
		const forbiddenInvoke = [
			"telemetry:setAnalyticsOptOut",
			"telemetry:getPolicy",
			"telemetry:setCloudUser",
			"telemetry:capture",
			"cloud:signIn",
			"cloud:signOut",
			"cloudCp:request",
			"theme:set",
			"theme:setWindowBackground",
			"daemon:start",
			"daemon:stop",
			"daemon:restart",
			"uiSettings:set",
			"notifications:show",
			"updater:install",
			"app:chooseDirectory",
			"triage.launch",
		];
		for (const channel of forbiddenInvoke) {
			expect(isStudioPopoutInvokeAllowed(channel)).toBe(false);
			await expect(guard.invoke(channel)).rejects.toThrow(/not allowed/);
		}
		const forbiddenListen = [
			"telemetry:policyChanged",
			"telemetry:clearRendererQueues",
			"app:openFolderPath",
			"notifications:playSound",
			"awake:state",
		];
		const listener = vi.fn();
		for (const channel of forbiddenListen) {
			expect(isStudioPopoutListenAllowed(channel)).toBe(false);
			expect(() => guard.on(channel, listener)).toThrow(/not allowed/);
			expect(() => guard.off(channel, listener)).toThrow(/not allowed/);
		}
		expect(raw.invoke).not.toHaveBeenCalled();
		expect(raw.on).not.toHaveBeenCalled();
		expect(raw.off).not.toHaveBeenCalled();
	});

	it("wires every allowed method on createStudioWindowAoBridge + createStudioBridge and blocks forbidden methods", async () => {
		const raw = makeFakeIpc();
		const guard = createStudioIpcGuard(raw);
		const studio = createStudioBridge(guard);
		const ao = createStudioWindowAoBridge(guard);

		await studio.popOut("p1");
		await studio.dockBack();
		await studio.focus();
		await studio.setKeepOnTop(true);
		await studio.state();
		await studio.openRoom({ projectId: "p1", jobId: "j1" });
		await studio.openSession({ projectId: "p1", sessionId: "s1", tab: "browser" });
		await guard.invoke(CREW_APPROVAL_SECRET_CHANNEL);
		await ao.daemon.getStatus();
		await ao.uiSettings.get();
		await ao.app.openExternal("https://example.com");
		await ao.clipboard.writeText("hello");
		await ao.clipboard.writeImage(new Uint8Array([1, 2]));
		await ao.chatImage.fetch("http://127.0.0.1/img.png");
		await ao.chatImage.save({ name: "a.png", bytes: new Uint8Array([3]) });

		const invokedChannels = new Set(raw.invoke.mock.calls.map(([ch]) => ch));
		expect([...invokedChannels].sort()).toEqual([...STUDIO_POPOUT_INVOKE_ALLOWLIST].sort());

		const unsubs = [
			studio.onChange(() => undefined),
			studio.onDockedBack(() => undefined),
			studio.onShowRoom(() => undefined),
			studio.onShowSession(() => undefined),
			ao.daemon.onStatus(() => undefined),
		];
		const listenedChannels = new Set(raw.on.mock.calls.map(([ch]) => ch));
		expect([...listenedChannels].sort()).toEqual(
			[
				STUDIO_CHANGED_CHANNEL,
				STUDIO_DOCKED_BACK_CHANNEL,
				STUDIO_SHOW_ROOM_CHANNEL,
				STUDIO_SHOW_SESSION_CHANNEL,
				"daemon:status",
			].sort(),
		);
		for (const u of unsubs) u();

		// Forbidden main-window-only methods reject without touching raw.invoke.
		const countBefore = raw.invoke.mock.calls.length;
		await expect(ao.telemetry.setAnalyticsOptOut()).rejects.toThrow(/blocked/);
		await expect(ao.telemetry.getPolicy()).rejects.toThrow(/blocked/);
		await expect(ao.cloud.signIn()).rejects.toThrow(/blocked/);
		await expect(ao.theme.set()).rejects.toThrow(/blocked/);
		await expect(ao.daemon.stop()).rejects.toThrow(/blocked/);
		await expect(ao.uiSettings.set()).rejects.toThrow(/blocked/);
		expect(raw.invoke.mock.calls.length).toBe(countBefore);
	});
});
