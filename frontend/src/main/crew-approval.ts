// Fork addition (Crew). Per-launch desktop app-only secret for crew plan
// approval. Passed to the daemon over its private stdin pipe (line 2, right
// after the browser runtime token) and never placed in any env var or file.
// Adopted daemons fail closed (IPC returns null).

import { randomBytes } from "node:crypto";
import type { IpcMain, WebContents } from "electron";
import { CREW_APPROVAL_SECRET_CHANNEL } from "../shared/crew-approval";

export type CrewApprovalDeps = {
	ipcMain: Pick<IpcMain, "handle">;
	/** True for the app's own main shell and Studio windows only. */
	isTrustedWindow: (sender: WebContents) => boolean;
	/** True only while this app owns the running daemon child process. */
	isDaemonOwned: () => boolean;
	/** Optional generator override for deterministic tests. */
	generateSecret?: () => string;
};

export type CrewApprovalController = {
	/** Generates and stores a fresh in-memory secret for the newly spawned daemon. */
	onDaemonSpawned(): string;
	/** Clears any stored secret (e.g. when adopting an existing daemon). */
	clear(): void;
};

/** Env marker telling the daemon to read line 2 of stdin as the crew approval secret. */
export function crewApprovalDaemonEnv(): Record<string, string> {
	return { AO_CREW_APPROVAL_SECRET_STDIN: "1" };
}

/** Formats the two-line private stdin handoff: browser runtime token, then crew approval secret. */
export function formatDaemonStdin(browserRuntimeToken: string, crewApprovalSecret: string): string {
	return `${browserRuntimeToken}\n${crewApprovalSecret}\n`;
}

export function registerCrewApproval(deps: CrewApprovalDeps): CrewApprovalController {
	const generate = deps.generateSecret ?? (() => randomBytes(32).toString("hex"));
	let currentSecret: string | null = null;

	deps.ipcMain.handle(CREW_APPROVAL_SECRET_CHANNEL, (event) => {
		if (!deps.isTrustedWindow(event.sender)) return null;
		if (!deps.isDaemonOwned()) return null;
		return currentSecret;
	});

	return {
		onDaemonSpawned() {
			currentSecret = generate();
			return currentSecret;
		},
		clear() {
			currentSecret = null;
		},
	};
}
