// Fork addition (Crew). IPC channel and header shared between Electron main,
// preload, and the renderer for desktop app-only crew plan approval.

export const CREW_APPROVAL_SECRET_CHANNEL = "crew:getApprovalSecret";
export const CREW_APPROVAL_HEADER = "X-AO-Crew-Approval-Secret";

export interface AoCrewApprovalBridge {
	/** Returns the per-launch approval secret when this app spawned the daemon, or null when adopted/unavailable. */
	getSecret(): Promise<string | null>;
}

declare global {
	interface Window {
		aoCrewApproval?: AoCrewApprovalBridge;
	}
}
