// Fork addition (Map): dedicated preload for the popped-out Map window.
import { contextBridge, ipcRenderer } from "electron";
import { createMapBridge, createMapIpcGuard } from "./preload/map-ipc-allowlist";
import { createStudioWindowAoBridge } from "./preload/studio-ipc-allowlist";

const guard = createMapIpcGuard(ipcRenderer);
contextBridge.exposeInMainWorld("aoMap", createMapBridge(guard));
contextBridge.exposeInMainWorld("ao", createStudioWindowAoBridge(guard));
