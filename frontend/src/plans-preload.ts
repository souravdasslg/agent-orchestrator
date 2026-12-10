// Fork addition (Plans). Dedicated sandboxed preload for the popped-out Plans window.

import { contextBridge, ipcRenderer } from "electron";
import { CREW_APPROVAL_SECRET_CHANNEL, type AoCrewApprovalBridge } from "./shared/crew-approval";
import { createPlansBridge, createPlansIpcGuard, createPlansWindowAoBridge } from "./preload/plans-ipc-allowlist";

const guard = createPlansIpcGuard(ipcRenderer);
const approvalBridge: AoCrewApprovalBridge = {
	getSecret: () => guard.invoke(CREW_APPROVAL_SECRET_CHANNEL) as Promise<string | null>,
};

contextBridge.exposeInMainWorld("aoPlans", createPlansBridge(guard));
contextBridge.exposeInMainWorld("aoCrewApproval", approvalBridge);
contextBridge.exposeInMainWorld("ao", createPlansWindowAoBridge(guard));
