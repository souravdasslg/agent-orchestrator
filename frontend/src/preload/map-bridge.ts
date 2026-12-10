// Fork addition (Map): window.aoMap preload bridge for main and popped-out windows.
import { contextBridge, ipcRenderer } from "electron";
import { createMapBridge } from "./map-ipc-allowlist";

contextBridge.exposeInMainWorld("aoMap", createMapBridge(ipcRenderer));
