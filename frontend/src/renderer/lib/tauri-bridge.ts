import type { AoBridge } from "../../preload";
import type { DaemonStatus } from "../../shared/daemon-status";
import { createDaemonBrowser } from "./daemon-browser";

type TauriUnlisten = () => void;

type TauriGlobal = {
	core?: {
		invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
	};
	event?: {
		listen: <T = unknown>(event: string, handler: (e: { payload: T }) => void) => Promise<TauriUnlisten>;
	};
	window?: {
		getCurrentWindow: () => {
			startDragging?: () => Promise<void>;
		};
	};
};

function getTauriGlobal(): TauriGlobal | null {
	if (typeof window === "undefined") return null;
	const tauri = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
	if (tauri?.core?.invoke) return tauri;
	return null;
}

export function isTauriRuntime(): boolean {
	return getTauriGlobal() !== null;
}

function subscribeTauriEvent<T>(tauri: TauriGlobal, eventName: string, listener: (payload: T) => void): () => void {
	if (!tauri.event?.listen) return () => undefined;
	let disposed = false;
	let unlisten: TauriUnlisten | null = null;
	void tauri.event
		.listen<T>(eventName, (event) => {
			if (!disposed) listener(event.payload);
		})
		.then((fn) => {
			if (disposed) fn();
			else unlisten = fn;
		})
		.catch(() => undefined);
	return () => {
		disposed = true;
		unlisten?.();
		unlisten = null;
	};
}

let dragHookInstalled = false;

function installTauriWindowDragBridge(tauri: TauriGlobal): void {
	if (dragHookInstalled || typeof document === "undefined") return;
	dragHookInstalled = true;
	document.documentElement.dataset.aoPlatform = /Mac/i.test(navigator.platform || navigator.userAgent) ? "darwin" : "other";
	document.addEventListener("mousedown", (event) => {
		if (event.button !== 0 || event.detail > 1) return;
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		if (target.closest("button, a, input, textarea, select, [role='button'], [role='tab'], [contenteditable='true']")) return;
		let node: Element | null = target;
		let draggable = false;
		while (node) {
			if (node.hasAttribute("data-tauri-drag-region")) {
				draggable = true;
				break;
			}
			const region = getComputedStyle(node).getPropertyValue("-webkit-app-region").trim();
			if (region === "no-drag") return;
			if (region === "drag") {
				draggable = true;
				break;
			}
			node = node.parentElement;
		}
		if (draggable) {
			void tauri.window?.getCurrentWindow().startDragging?.().catch(() => undefined);
		}
	});
}

export function createTauriBridge(fallback: AoBridge): AoBridge {
	const tauri = getTauriGlobal();
	if (!tauri?.core) return fallback;
	installTauriWindowDragBridge(tauri);
	const invoke = tauri.core.invoke;
	const openExternal = (url: string) => invoke<void>("app_open_external", { url });
	const writeText = (text: string) => invoke<void>("clipboard_write_text", { text });

	return {
		...fallback,
		app: {
			...fallback.app,
			getVersion: () => invoke<string>("app_get_version"),
			openExternal,
			chooseDirectory: (input?: string | { title?: string; defaultPath?: string }) => {
				const title = typeof input === "string" ? input : input?.title ?? null;
				return invoke<string | null>("app_choose_directory", { title });
			},
		},
		clipboard: {
			...fallback.clipboard,
			readText: () => invoke<string>("clipboard_read_text"),
			writeText,
		},
		daemon: {
			getStatus: () => invoke<DaemonStatus>("daemon_get_status"),
			start: () => invoke<DaemonStatus>("daemon_start"),
			stop: () => invoke<DaemonStatus>("daemon_stop"),
			restart: () => invoke<DaemonStatus>("daemon_restart"),
			onStatus: (listener: (status: DaemonStatus) => void) =>
				subscribeTauriEvent<DaemonStatus>(tauri, "ao:daemon-status", listener),
		},
		window: {
			...fallback.window,
			isFullScreen: () => invoke<boolean>("window_is_fullscreen"),
			onFullScreen: (listener: (fullScreen: boolean) => void) =>
				subscribeTauriEvent<boolean>(tauri, "ao:window-fullscreen", listener),
			isMaximized: () => invoke<boolean>("window_is_maximized"),
			onMaximized: (listener: (maximized: boolean) => void) =>
				subscribeTauriEvent<boolean>(tauri, "ao:window-maximized", listener),
			isFocused: () => invoke<boolean>("window_is_focused"),
			onFocused: (listener: (focused: boolean) => void) =>
				subscribeTauriEvent<boolean>(tauri, "ao:window-focused", listener),
		},
		theme: {
			...fallback.theme,
			setWindowMaterial: (material) =>
				invoke<{ applied: boolean; requiresRestart: boolean }>("theme_set_window_material", { material }),
			setWindowTranslucent: async (translucent: boolean) => {
				await invoke("theme_set_window_material", { material: translucent ? "subtle" : "solid" });
			},
		},
		browser: createDaemonBrowser(fallback.browser, {
			apiBaseUrl: async () => {
				const { state, port } = await invoke<DaemonStatus>("daemon_get_status");
				return state === "ready" && port ? `http://127.0.0.1:${port}` : "";
			},
			openExternal,
			writeText,
		}),
	};
}
