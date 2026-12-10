// Fork addition (Plans). Exposes window.aoPlans in the main window preload.

import { contextBridge, ipcRenderer } from "electron";
import { createPlansBridge } from "./plans-ipc-allowlist";

contextBridge.exposeInMainWorld("aoPlans", createPlansBridge(ipcRenderer));
