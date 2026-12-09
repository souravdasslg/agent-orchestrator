// Fork addition (Crew). Exposes window.aoCrewApproval so trusted desktop
// windows can attach the per-launch approval secret header on plan approval.

import { contextBridge, ipcRenderer } from "electron";
import { CREW_APPROVAL_SECRET_CHANNEL, type AoCrewApprovalBridge } from "../shared/crew-approval";

const bridge: AoCrewApprovalBridge = {
	getSecret: () => ipcRenderer.invoke(CREW_APPROVAL_SECRET_CHANNEL) as Promise<string | null>,
};

contextBridge.exposeInMainWorld("aoCrewApproval", bridge);
