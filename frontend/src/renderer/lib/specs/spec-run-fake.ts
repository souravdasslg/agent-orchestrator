// Fork addition (Specs): plays a made-up run in previews and tests. Its text and timing are invented.
import type { SpecRunEvent } from "./spec-run";
import type { SpecRunMessage, SpecRunsClient } from "./spec-run-client";
import { demoRun, type DemoTrouble } from "./spec-run-demo";
import { formatSpecMarkdown } from "./spec-parse";
import { getSharedSpecsFake, type SpecsFake } from "./specs-fake";
import type { CurrentSpecRun, SpecRunInfo, StartSpecRunRequest } from "./specs-types";

declare global {
	/** Set by tests: how many times faster than life the run goes, and what goes wrong in it. */
	var aoSpecRunDemo: { speed?: number; trouble?: DemoTrouble } | undefined;
}

interface Written {
	id: string;
	title: string;
	text: string;
}

export class SpecRunsFake implements SpecRunsClient {
	private run: SpecRunInfo | null = null;
	private log: SpecRunEvent[] = [];
	private script: SpecRunEvent[] = [];
	private listeners = new Set<(message: SpecRunMessage) => void>();
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly projectId: string,
		private readonly specs: SpecsFake,
	) {}

	async current(): Promise<CurrentSpecRun> {
		return this.run ? { run: this.run } : { offer: { codeFiles: 1840, agents: 3, harness: "claude-code" } };
	}

	async start(_projectId: string, input: StartSpecRunRequest): Promise<SpecRunInfo> {
		const { speed = 1, trouble = "none" } = globalThis.aoSpecRunDemo ?? {};
		const from = Date.now();
		this.log = [];
		this.script = demoRun(input.agents || 3, trouble).map((e) => ({ ...e, at: from + e.at / speed, ...("until" in e && e.until ? { until: from + e.until / speed } : {}) }) as SpecRunEvent);
		this.run = {
			id: `srun-${from}`,
			projectId: this.projectId,
			kind: input.kind ?? "write",
			state: "running",
			harness: "claude-code",
			filesFound: 1840,
			createdAt: new Date(from).toISOString(),
			features: [],
			agents: [],
		};
		this.play();
		return this.run;
	}

	private play() {
		this.timer ??= setInterval(() => this.catchUp(), 60);
		this.catchUp();
	}

	private rest() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	private catchUp() {
		const now = Date.now();
		const due = this.script.filter((e) => e.at <= now);
		if (due.length === 0 || !this.run) return;
		this.script = this.script.slice(due.length);
		const last = due.at(-1)!.type;
		if (last === "finished" || last === "failed") {
			this.run = { ...this.run, state: last };
			this.rest();
		}
		this.add(due);
	}

	private add(events: SpecRunEvent[]) {
		this.log.push(...events);
		for (const fn of this.listeners) fn({ seq: this.log.length, state: this.run!.state, events });
	}

	async stop(): Promise<SpecRunInfo> {
		this.rest();
		this.run = { ...this.run!, state: "stopped" };
		this.add([{ at: Date.now(), type: "stopped" }]);
		return this.run;
	}

	async goOn(): Promise<SpecRunInfo> {
		const now = Date.now();
		const wait = now - (this.script[0]?.at ?? now);
		this.script = this.script.map((e) => ({ ...e, at: e.at + wait }));
		this.run = { ...this.run!, state: "running" };
		this.add([{ at: now, type: "resumed" }]);
		this.play();
		return this.run;
	}

	private written(): Written[] {
		const features = new Map<string, Written>();
		const done = new Set<string>();
		for (const e of this.log) {
			if (e.type === "featureFound") features.set(e.featureId, { id: e.featureId, title: e.title, text: "" });
			else if (e.type === "writingStarted") features.get(e.featureId)!.text = "";
			else if (e.type === "textWritten") features.get(e.featureId)!.text += e.text;
			else if (e.type === "featureWritten") done.add(e.featureId);
		}
		return [...features.values()].filter((f) => done.has(f.id));
	}

	async keep(_projectId: string, _runId: string, featureIds: string[]): Promise<SpecRunInfo> {
		for (const feature of this.written().filter((f) => featureIds.includes(f.id))) {
			const id = `F-${(await this.specs.getTree(this.projectId)).highestFeatureId + 1}`;
			const [summary = "", ...rules] = feature.text.split("\n").filter(Boolean);
			await this.specs.createFeature(this.projectId, {
				area: "app",
				title: feature.title,
				raw: formatSpecMarkdown({
					id,
					title: feature.title,
					status: "shipped",
					needs: [],
					replaces: [],
					why: "",
					requirements: rules.map((text, i) => ({ id: `R-${i + 1}`, text })),
					not_in_feature: "",
					extra_sections: [
						{ heading: "Summary", body: summary },
						{ heading: "Outline", body: rules.map((text, i) => `- R-${i + 1} ${text}`).join("\n") },
					],
				}),
			});
		}
		return this.close("kept");
	}

	discard = async (): Promise<SpecRunInfo> => this.close("discarded");

	private close(state: "kept" | "discarded"): SpecRunInfo {
		this.rest();
		const run = { ...this.run!, state };
		this.run = null;
		return run;
	}

	follow(_projectId: string, _runId: string, onMessage: (message: SpecRunMessage) => void): () => void {
		if (this.run) onMessage({ seq: this.log.length, state: this.run.state, events: this.log });
		this.listeners.add(onMessage);
		return () => this.listeners.delete(onMessage);
	}
}

const shared = new Map<string, SpecRunsFake>();

export function getSharedSpecRunsFake(projectId: string): SpecRunsFake {
	let fake = shared.get(projectId);
	if (!fake) shared.set(projectId, (fake = new SpecRunsFake(projectId, getSharedSpecsFake(projectId))));
	return fake;
}
