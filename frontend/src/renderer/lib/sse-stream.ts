// Fork addition: one auto-reconnecting EventSource, shared by the Plans and Specs live streams.
import {
	eventStreamBaseUrl,
	getApiBaseUrl,
	hasTrustedApiBaseUrl,
	subscribeApiBaseUrl,
} from "./api-client";
import { computeSseRetryDelayMs } from "./sse-backoff";

export const EVENTSOURCE_CLOSED = 2;
export const SSE_READY_EVENT_TYPE = "ready";

export interface EventSourceLike {
	readyState?: number;
	onerror?: ((ev: Event) => unknown) | null;
	addEventListener(type: string, listener: EventListener): void;
	removeEventListener(type: string, listener: EventListener): void;
	close(): void;
}

export interface SseStreamTransport {
	hasTrustedBase: () => boolean;
	getBaseUrl: () => string;
	subscribeBaseUrl: (listener: () => void) => () => void;
	createEventSource: (url: string) => EventSourceLike;
	retryDelayMs: (failures: number) => number;
}

export const defaultSseTransport: SseStreamTransport = {
	hasTrustedBase: () => hasTrustedApiBaseUrl(),
	getBaseUrl: () => getApiBaseUrl(),
	subscribeBaseUrl: (listener) => subscribeApiBaseUrl(listener),
	createEventSource: (url) => new EventSource(url) as unknown as EventSourceLike,
	retryDelayMs: (failures) => computeSseRetryDelayMs(failures),
};

export function sseUrl(baseUrl: string, path: string): string {
	return `${baseUrl ? eventStreamBaseUrl(baseUrl) : ""}${path}`;
}

export interface SseStreamOptions<Target extends string> {
	urlFor: (baseUrl: string, target: Target) => string;
	eventType: string;
	onEvent: (event: Event) => void;
	onReady: () => void;
	/** The connection broke; it is being opened again. */
	onLost?: () => void;
	transport?: SseStreamTransport;
}

/** Keeps one EventSource open on the current target, waiting for a trusted API base and retrying with backoff. */
export class SseStream<Target extends string> {
	private target: Target | null = null;
	private source: EventSourceLike | null = null;
	private activeTarget: Target | null = null;
	private activeBaseUrl: string | undefined;
	private stopBaseUrl: (() => void) | null = null;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private failures = 0;
	private connected = false;
	private readonly options: SseStreamOptions<Target>;
	private readonly transport: SseStreamTransport;
	private readonly onEvent: EventListener;
	private readonly onReady: EventListener;

	constructor(options: SseStreamOptions<Target>) {
		this.options = options;
		this.transport = options.transport ?? defaultSseTransport;
		this.onEvent = (event) => options.onEvent(event);
		this.onReady = () => {
			this.failures = 0;
			this.connected = true;
			options.onReady();
		};
	}

	setTarget(target: Target | null): void {
		this.target = target;
		if (target === null) {
			this.stopBaseUrl?.();
			this.stopBaseUrl = null;
		} else {
			this.stopBaseUrl ??= this.transport.subscribeBaseUrl(() => this.sync());
		}
		this.sync();
	}

	isOpen(): boolean {
		return this.source !== null;
	}

	isConnected(): boolean {
		return this.connected && this.source !== null;
	}

	currentTarget(): Target | null {
		return this.activeTarget;
	}

	private sync(): void {
		if (this.target === null) {
			this.failures = 0;
			this.close();
			return;
		}
		if (!this.transport.hasTrustedBase()) {
			this.close();
			return;
		}
		const baseUrl = this.transport.getBaseUrl();
		if (this.activeTarget === this.target && this.activeBaseUrl === baseUrl && (this.source || this.retryTimer)) {
			return;
		}
		this.close();
		this.open(baseUrl, this.target);
	}

	private open(baseUrl: string, target: Target): void {
		if (this.transport.createEventSource === defaultSseTransport.createEventSource && typeof EventSource === "undefined") {
			return;
		}
		try {
			const next = this.transport.createEventSource(this.options.urlFor(baseUrl, target));
			this.source = next;
			this.activeTarget = target;
			this.activeBaseUrl = baseUrl;
			next.addEventListener(SSE_READY_EVENT_TYPE, this.onReady);
			next.addEventListener(this.options.eventType, this.onEvent);
			next.onerror = () => {
				if (this.source !== next) return;
				this.options.onLost?.();
				if (next.readyState !== undefined && next.readyState !== EVENTSOURCE_CLOSED) return;
				this.closeSourceOnly();
				this.failures += 1;
				this.retryTimer = setTimeout(() => {
					this.retryTimer = null;
					this.sync();
				}, this.transport.retryDelayMs(this.failures));
			};
		} catch {
			this.source = null;
			this.activeTarget = null;
			this.activeBaseUrl = undefined;
		}
	}

	private closeSourceOnly(): void {
		const cur = this.source;
		this.source = null;
		this.connected = false;
		if (!cur) return;
		try {
			cur.onerror = null;
			cur.removeEventListener(SSE_READY_EVENT_TYPE, this.onReady);
			cur.removeEventListener(this.options.eventType, this.onEvent);
			cur.close();
		} catch {
			// Ignore close errors.
		}
	}

	private close(): void {
		if (this.retryTimer) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.closeSourceOnly();
		this.activeTarget = null;
		this.activeBaseUrl = undefined;
	}
}
