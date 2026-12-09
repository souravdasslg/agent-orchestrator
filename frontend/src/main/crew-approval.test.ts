// @vitest-environment node
// Fork addition (Crew): tests for Electron main's per-launch approval secret
// handoff and adopted-daemon fail-closed policy (Option A).

import type { IpcMainInvokeEvent, WebContents } from "electron";
import { describe, expect, it } from "vitest";
import { CREW_APPROVAL_SECRET_CHANNEL } from "../shared/crew-approval";
import { crewApprovalDaemonEnv, formatDaemonStdin, registerCrewApproval } from "./crew-approval";

describe("crewApproval", () => {
	it("formats a two-line stdin payload and exposes only the env marker (never the secret)", () => {
		const env = crewApprovalDaemonEnv();
		expect(env).toEqual({ AO_CREW_APPROVAL_SECRET_STDIN: "1" });
		expect(formatDaemonStdin("browser-tok", "crew-sec")).toBe("browser-tok\ncrew-sec\n");
	});

	it("returns the secret only to trusted windows when this app owns the daemon, and fails closed on adopted daemons", () => {
		let handler: ((event: IpcMainInvokeEvent) => unknown) | undefined;
		const mainWindow = { id: 1 } as WebContents;
		const studioWindow = { id: 2 } as WebContents;
		const untrustedWindow = { id: 3 } as WebContents;
		let owned = false;
		let seq = 0;

		const controller = registerCrewApproval({
			ipcMain: {
				handle(channel, fn) {
					if (channel === CREW_APPROVAL_SECRET_CHANNEL) handler = fn as (event: IpcMainInvokeEvent) => unknown;
				},
			},
			isTrustedWindow: (sender) => sender === mainWindow || sender === studioWindow,
			isDaemonOwned: () => owned,
			generateSecret: () => `secret-${++seq}`,
		});

		expect(handler).toBeDefined();
		// Adopted daemon (never spawned by this app): must return null (fail closed).
		expect(handler!({ sender: mainWindow } as IpcMainInvokeEvent)).toBeNull();
		expect(handler!({ sender: studioWindow } as IpcMainInvokeEvent)).toBeNull();

		// App spawns its own daemon: trusted windows get the secret; untrusted gets null.
		owned = true;
		const s1 = controller.onDaemonSpawned();
		expect(s1).toBe("secret-1");
		expect(handler!({ sender: mainWindow } as IpcMainInvokeEvent)).toBe("secret-1");
		expect(handler!({ sender: studioWindow } as IpcMainInvokeEvent)).toBe("secret-1");
		expect(handler!({ sender: untrustedWindow } as IpcMainInvokeEvent)).toBeNull();

		// If the owned daemon exits and the app adopts another daemon, fail closed again.
		owned = false;
		expect(handler!({ sender: mainWindow } as IpcMainInvokeEvent)).toBeNull();

		// Respawning rotates the secret.
		owned = true;
		const s2 = controller.onDaemonSpawned();
		expect(s2).toBe("secret-2");
		expect(handler!({ sender: mainWindow } as IpcMainInvokeEvent)).toBe("secret-2");
	});
});
