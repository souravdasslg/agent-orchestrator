// Fork addition (Team). A made-up team program on this computer, which a spec
// can close and open again.
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";

export interface TeamStep {
	person: string;
	you?: boolean;
	agent?: string;
	state?: "started" | "finished" | "waiting";
	doing: string;
	minutesAgo?: number;
}

const SETTINGS_PAGE = `<!doctype html><title>Settings</title><body style="margin:0"><h2>What you share</h2><button>Share</button>
<script>
addEventListener("message", (e) => { if (e.data.type === "team:theme") document.body.dataset.mode = e.data.mode; });
addEventListener("keydown", (e) => { if (e.key === "Escape") parent.postMessage({ type: "team:escape" }, "*"); });
parent.postMessage({ type: "team:ready" }, "*"); parent.postMessage({ type: "team:height", height: 432 }, "*");
</script>`;

/** The fake daemon replaces every event stream in the page. This gives the team's back its real one. */
export async function keepTeamStream(page: Page, installFakes: () => Promise<unknown>) {
	await page.addInitScript(() => {
		(window as unknown as { __realEventSource: typeof EventSource }).__realEventSource = window.EventSource;
	});
	await installFakes();
	await page.addInitScript(() => {
		const real = (window as unknown as { __realEventSource: typeof EventSource }).__realEventSource;
		window.EventSource = new Proxy(window.EventSource, {
			construct: (fake, [url, init]) => (String(url).endsWith("/team/events") ? new real(url, init) : new fake(url, init)),
		});
	});
}

export class TeamProgramStub {
	private server?: Server;
	private port = 0;
	private readers = new Set<ServerResponse>();
	private heard: object[] = [];

	get address() {
		return `http://127.0.0.1:${this.port}`;
	}

	tell({ person, you, agent = "Claude", state = "started", doing, minutesAgo = 0 }: TeamStep) {
		const step = {
			v: 1,
			id: `step-${this.heard.length}`,
			at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
			person: { id: person.toLowerCase(), name: person, you },
			agent: { id: agent, name: agent },
			state,
			doing,
		};
		this.heard.push(step);
		for (const reader of this.readers) reader.write(`event: activity\ndata: ${JSON.stringify(step)}\n\n`);
	}

	async open() {
		this.server = createServer((request, response) => {
			response.setHeader("Access-Control-Allow-Origin", "*");
			const path = request.url ?? "";
			if (path === "/team.json") {
				response.setHeader("Content-Type", "application/json");
				response.end(JSON.stringify({ team: 1, name: "Night shift", events: "/team/events", settings: "/ui/settings", projectSettings: "/ui/project/{projectId}" }));
			} else if (path === "/team/events") {
				response.writeHead(200, { "Content-Type": "text/event-stream" });
				const say = (event: string, data: object) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
				say("team", { team: 1, name: "Night shift", you: "Me", sharing: false, listening: "on", since: new Date().toISOString() });
				for (const step of this.heard) say("activity", step);
				say("ready", {});
				this.readers.add(response);
				response.on("close", () => this.readers.delete(response));
			} else if (path.startsWith("/ui/")) {
				response.setHeader("Content-Type", "text/html");
				response.end(SETTINGS_PAGE);
			} else response.writeHead(404).end();
		});
		await new Promise<void>((resolve) => this.server?.listen(this.port, "127.0.0.1", resolve));
		this.port = (this.server.address() as AddressInfo).port;
	}

	async close() {
		const server = this.server;
		this.server = undefined;
		if (!server) return;
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
}
