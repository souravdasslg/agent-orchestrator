import type { AoBridge } from "../../preload";
import type { BrowserAgentActivityState, BrowserNavState, BrowserTabsState } from "../../main/browser-view-host";

type BrowserBridge = AoBridge["browser"];

export type LiveBrowserDialog = { type: string; message: string; defaultPrompt?: string };

type LivePageState = {
	url: string;
	title: string;
	loading: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	error?: string;
	activeTabId: string;
	tabs: Array<{ id: string; title: string; url: string; active: boolean }>;
	dialog?: LiveBrowserDialog;
};

export type LiveBrowserInput =
	| { kind: "pointer"; phase: "down" | "move" | "up"; x: number; y: number; button: string; modifiers: string[] }
	| { kind: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers: string[] }
	| { kind: "key"; phase: "down" | "up"; key: string; code: string; modifiers: string[] }
	| { kind: "text"; value: string }
	| { kind: "copy"; cut: boolean };

type Command = { type: "input" | "navigate" | "tab" | "view" | "dialog"; payload: unknown };

const FRAME_HEADER_BYTES = 22;
const COMMAND_TIMEOUT_MS = 10_000;
const FIRST_STATE_TIMEOUT_MS = 3_000;
const MAX_RETRY_DELAY_MS = 10_000;
const VIEW_SETTLE_MS = 120;
const MAX_QUEUED_COMMANDS = 32;
// Sessions keep their connection after you switch away, up to this many.
const MAX_CONNECTIONS = 4;
const TEXT_CHUNK = 4_000;

const BLANK_PAGE: LivePageState = {
	url: "",
	title: "",
	loading: false,
	canGoBack: false,
	canGoForward: false,
	activeTabId: "",
	tabs: [],
};

const navListeners = new Set<(state: BrowserNavState) => void>();
const tabsListeners = new Set<(state: BrowserTabsState) => void>();
const activityListeners = new Set<(state: BrowserAgentActivityState) => void>();
const connections = new Map<string, LiveBrowser>();

/** What the desktop shell provides; the rest goes straight to the daemon. */
export type DaemonBrowserShell = {
	apiBaseUrl: () => Promise<string>;
	openExternal: (url: string) => Promise<void>;
	writeText: (text: string) => Promise<void>;
};
let shell: DaemonBrowserShell | undefined;

function viewIdFor(sessionId: string): string {
	return `daemon:${sessionId}`;
}

function subscribe<T>(listeners: Set<T>, listener: T): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** One session's connection to the page the daemon's Chrome is drawing. */
export class LiveBrowser {
	readonly viewId: string;
	page = BLANK_PAGE;
	private socket: WebSocket | null = null;
	private closed = false;
	private connecting = false;
	private received = false;
	private retries = 0;
	private retryTimer: number | undefined;
	private viewTimer: number | undefined;
	private view = { visible: false, width: 0, height: 0 };
	private queued: Command[] = [];
	private lastFrame: Blob | null = null;
	private readonly frameListeners = new Set<(jpeg: Blob | null) => void>();
	private readonly pageListeners = new Set<() => void>();

	constructor(private readonly sessionId: string) {
		this.viewId = viewIdFor(sessionId);
		void this.connect();
	}

	navState(): BrowserNavState {
		const { url, title, canGoBack, canGoForward, loading, error } = this.page;
		return {
			viewId: this.viewId,
			url: url === "about:blank" ? "" : url,
			title: url === "about:blank" ? "" : title,
			canGoBack,
			canGoForward,
			isLoading: loading,
			...(error ? { error } : {}),
		};
	}

	tabsState(): BrowserTabsState {
		return { viewId: this.viewId, activeTabId: this.page.activeTabId, tabs: this.page.tabs };
	}

	send(command: Command): void {
		if (this.socket?.readyState === WebSocket.OPEN) {
			this.socket.send(JSON.stringify(command));
			return;
		}
		// Input belongs to the picture on screen; replaying it later would click blind.
		if (command.type === "input") return;
		if (this.queued.length < MAX_QUEUED_COMMANDS) this.queued.push(command);
		void this.connect();
	}

	input(input: LiveBrowserInput): void {
		this.send({ type: "input", payload: input });
	}

	insertText(text: string): void {
		for (let at = 0; at < text.length; at += TEXT_CHUNK) {
			this.input({ kind: "text", value: text.slice(at, at + TEXT_CHUNK) });
		}
	}

	setVisible(visible: boolean): void {
		if (this.view.visible === visible) return;
		this.view.visible = visible;
		if (visible) void this.connect();
		this.sendView();
	}

	setSize(width: number, height: number): void {
		const next = { width: Math.round(width), height: Math.round(height) };
		if (next.width <= 0 || next.height <= 0) return;
		if (next.width === this.view.width && next.height === this.view.height) return;
		const first = this.view.width === 0;
		Object.assign(this.view, next);
		window.clearTimeout(this.viewTimer);
		if (first) this.sendView();
		else this.viewTimer = window.setTimeout(() => this.sendView(), VIEW_SETTLE_MS);
	}

	onFrame(listener: (jpeg: Blob | null) => void): () => void {
		if (this.lastFrame) listener(this.lastFrame);
		return subscribe(this.frameListeners, listener);
	}

	onPage(listener: () => void): () => void {
		return subscribe(this.pageListeners, listener);
	}

	/** Resolves once the page satisfies `ready`, or rejects when it never does. */
	waitFor(ready: (page: LivePageState) => boolean, timeoutMs = COMMAND_TIMEOUT_MS): Promise<void> {
		if (this.received && ready(this.page)) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const stop = this.onPage(() => {
				if (!ready(this.page)) return;
				window.clearTimeout(timer);
				stop();
				resolve();
			});
			const timer = window.setTimeout(() => {
				stop();
				reject(new Error("The browser did not respond"));
			}, timeoutMs);
		});
	}

	close(): void {
		this.closed = true;
		window.clearTimeout(this.retryTimer);
		window.clearTimeout(this.viewTimer);
		this.socket?.close();
		this.socket = null;
		connections.delete(this.sessionId);
	}

	get visible(): boolean {
		return this.view.visible;
	}

	private sendView(): void {
		if (this.socket?.readyState !== WebSocket.OPEN) return;
		if (this.view.visible && this.view.width === 0) return;
		this.send({ type: "view", payload: { ...this.view, scale: window.devicePixelRatio || 1 } });
	}

	private async connect(): Promise<void> {
		if (this.closed || this.socket || this.connecting) return;
		this.connecting = true;
		const base = await (shell?.apiBaseUrl() ?? Promise.resolve("")).catch(() => "");
		this.connecting = false;
		if (this.closed) return;
		if (!base) return this.retryLater();
		window.clearTimeout(this.retryTimer);
		const socket = new WebSocket(
			`${base.replace(/^http/i, "ws")}/api/v1/sessions/${encodeURIComponent(this.sessionId)}/browser/desktop-live`,
		);
		socket.binaryType = "arraybuffer";
		this.socket = socket;
		socket.onopen = () => {
			if (this.socket !== socket) return;
			this.retries = 0;
			this.sendView();
			for (const command of this.queued.splice(0)) this.send(command);
		};
		socket.onmessage = (event) => {
			if (this.socket === socket) this.receive(event.data);
		};
		socket.onclose = () => {
			if (this.socket !== socket) return;
			this.socket = null;
			this.retryLater();
		};
	}

	private retryLater(): void {
		if (this.closed) return;
		window.clearTimeout(this.retryTimer);
		const delay = Math.min(500 * 2 ** this.retries, MAX_RETRY_DELAY_MS);
		this.retries += 1;
		this.retryTimer = window.setTimeout(() => void this.connect(), delay);
	}

	private receive(data: unknown): void {
		if (data instanceof ArrayBuffer) {
			if (data.byteLength <= FRAME_HEADER_BYTES) return;
			this.showFrame(new Blob([data.slice(FRAME_HEADER_BYTES)], { type: "image/jpeg" }));
			return;
		}
		if (typeof data !== "string") return;
		const message = JSON.parse(data) as { type: string; payload?: unknown };
		if (message.type === "state") {
			const next = message.payload as LivePageState;
			const loadFailed = this.page.loading && !next.loading && Boolean(next.error);
			if (loadFailed || next.activeTabId !== this.page.activeTabId) this.showFrame(null);
			this.page = next;
			this.received = true;
			navListeners.forEach((listener) => listener(this.navState()));
			tabsListeners.forEach((listener) => listener(this.tabsState()));
			this.pageListeners.forEach((listener) => listener());
		} else if (message.type === "clipboard") {
			void shell?.writeText((message.payload as { text: string }).text).catch(() => undefined);
		} else if (message.type === "activity") {
			const activity = message.payload as { action: string; phase: "started" | "finished"; commandId: string };
			const state = { viewId: this.viewId, active: activity.phase === "started", ...activity };
			activityListeners.forEach((listener) => listener(state));
		}
	}

	private showFrame(frame: Blob | null): void {
		this.lastFrame = frame;
		this.frameListeners.forEach((listener) => listener(frame));
	}
}

export function liveBrowser(sessionId: string): LiveBrowser {
	const existing = connections.get(sessionId);
	if (existing) {
		connections.delete(sessionId);
		connections.set(sessionId, existing);
		return existing;
	}
	for (const connection of connections.values()) {
		if (connections.size < MAX_CONNECTIONS) break;
		if (!connection.visible) connection.close();
	}
	const created = new LiveBrowser(sessionId);
	connections.set(sessionId, created);
	return created;
}

function byViewId(viewId: string): LiveBrowser {
	return liveBrowser(viewId.slice(viewIdFor("").length));
}

function isBlank(url: string): boolean {
	return !url || url === "about:blank";
}

/** The Browser tab's bridge when the daemon's Chrome draws the page, not Electron. */
export function createDaemonBrowser(fallback: BrowserBridge, desktop: DaemonBrowserShell): BrowserBridge {
	shell = desktop;
	const navigate = async (viewId: string, action: string, url?: string): Promise<BrowserNavState> => {
		const browser = byViewId(viewId);
		browser.send({ type: "navigate", payload: { action, ...(url ? { url } : {}) } });
		return browser.navState();
	};
	const changeTabs = async (viewId: string, payload: { action: string; tabId?: string; url?: string }, done: (page: LivePageState) => boolean) => {
		const browser = byViewId(viewId);
		browser.send({ type: "tab", payload });
		await browser.waitFor(done);
		return browser.tabsState();
	};
	return {
		...fallback,
		nativeCompositionEnabled: false,
		ensure: async (sessionId) => {
			const browser = liveBrowser(sessionId);
			await browser.waitFor(() => true, FIRST_STATE_TIMEOUT_MS).catch(() => undefined);
			return browser.navState();
		},
		setBounds: ({ viewId, visible }) => {
			const browser = connections.get(viewId.slice(viewIdFor("").length));
			if (browser) browser.setVisible(visible);
			else if (visible) byViewId(viewId).setVisible(true);
		},
		navigate: async ({ viewId, url }) => ({ ...(await navigate(viewId, "open", url)), url, isLoading: true }),
		clear: async (viewId) => ({ ...(await navigate(viewId, "clear")), url: "", title: "" }),
		goBack: (viewId) => navigate(viewId, "back"),
		goForward: (viewId) => navigate(viewId, "forward"),
		reload: (viewId) => navigate(viewId, "reload"),
		stop: (viewId) => navigate(viewId, "stop"),
		getTabs: async (viewId) => byViewId(viewId).tabsState(),
		openTab: ({ viewId, url }) => {
			const known = new Set(byViewId(viewId).page.tabs.map((tab) => tab.id));
			return changeTabs(viewId, { action: "new", ...(url ? { url } : {}) }, (page) => page.tabs.some((tab) => !known.has(tab.id)));
		},
		selectTab: ({ viewId, tabId }) => changeTabs(viewId, { action: "select", tabId }, (page) => page.activeTabId === tabId),
		closeTab: ({ viewId, tabId }) => changeTabs(viewId, { action: "close", tabId }, (page) => !page.tabs.some((tab) => tab.id === tabId)),
		openInUserBrowser: async (viewId) => {
			const { url } = byViewId(viewId).page;
			if (!isBlank(url)) await desktop.openExternal(url);
			return { name: "", chrome: false };
		},
		destroy: (viewId) => connections.get(viewId.slice(viewIdFor("").length))?.close(),
		onNavState: (listener) => subscribe(navListeners, listener),
		onTabsState: (listener) => subscribe(tabsListeners, listener),
		onAgentActivity: (listener) => subscribe(activityListeners, listener),
	};
}
