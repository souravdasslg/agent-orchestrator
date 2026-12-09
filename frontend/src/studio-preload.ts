// Fork addition (Crew): dedicated preload for the popped-out Studio window.
// Exposes window.aoStudio, window.aoCrewApproval, and a strictly allowlisted
// window.ao bridge so main-window-only IPC cannot be invoked from the pop-out.

import { contextBridge, ipcRenderer } from "electron";
import { CREW_APPROVAL_SECRET_CHANNEL, type AoCrewApprovalBridge } from "./shared/crew-approval";
import { createStudioBridge, createStudioIpcGuard, createStudioWindowAoBridge } from "./preload/studio-ipc-allowlist";

const guard = createStudioIpcGuard(ipcRenderer);

const studioBridge = createStudioBridge(guard);
const approvalBridge: AoCrewApprovalBridge = {
	getSecret: () => guard.invoke(CREW_APPROVAL_SECRET_CHANNEL) as Promise<string | null>,
};
const aoBridge = createStudioWindowAoBridge(guard);

contextBridge.exposeInMainWorld("aoStudio", studioBridge);
contextBridge.exposeInMainWorld("aoCrewApproval", approvalBridge);
contextBridge.exposeInMainWorld("ao", aoBridge);
