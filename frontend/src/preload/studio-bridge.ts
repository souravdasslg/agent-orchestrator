// Fork addition (Crew). window.aoStudio: the Studio window's bridge to the main
// process, the same in the main window and the Studio window. Pops the Studio
// window out, docks it back, brings it forward, keeps it on top, opens a crew
// room in the main window, and hears about every change.

import { contextBridge, ipcRenderer } from "electron";
import { createStudioBridge } from "./studio-ipc-allowlist";

contextBridge.exposeInMainWorld("aoStudio", createStudioBridge(ipcRenderer));
