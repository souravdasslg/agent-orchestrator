// Fork addition (Plans). Dedicated sandboxed preload for the popped-out Plans window.

import { contextBridge, ipcRenderer } from "electron";
import { CREW_APPROVAL_SECRET_CHANNEL, type AoCrewApprovalBridge } from "./shared/crew-approval";
import { createPlansBridge } from "./preload/plans-ipc-allowlist";
import { createStudioIpcGuard, createStudioWindowAoBridge } from "./preload/studio-ipc-allowlist";

const guard = createStudioIpcGuard(ipcRenderer);
const approvalBridge: AoCrewApprovalBridge = {
	getSecret: () => guard.invoke(CREW_APPROVAL_SECRET_CHANNEL) as Promise<string | null>,
};

contextBridge.exposeInMainWorld("aoPlans", createPlansBridge(ipcRenderer));
contextBridge.exposeInMainWorld("aoCrewApproval", approvalBridge);
contextBridge.exposeInMainWorld("ao", createStudioWindowAoBridge(guard));
