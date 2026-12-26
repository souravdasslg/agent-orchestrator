import { gunzipSync } from "node:zlib";
import { vi } from "vitest";

/**
 * Collects the events the real PostHog SDK sends, as they are on the wire, and keeps them off
 * the network. The SDK holds on to the `fetch` it finds at load, so call this before importing it.
 */
export function capturePostHogEvents(): Array<Record<string, unknown>> {
	const events: Array<Record<string, unknown>> = [];
	vi.stubGlobal("fetch", async (url: string, init?: { body?: string | ArrayBuffer }) => {
		if (init?.body && !url.includes("/flags")) {
			const text = typeof init.body === "string" ? init.body : gunzipSync(new Uint8Array(init.body)).toString();
			events.push(...(JSON.parse(text) as { batch: Array<Record<string, unknown>> }).batch);
		}
		return new Response("{}", { status: 200 });
	});
	return events;
}
