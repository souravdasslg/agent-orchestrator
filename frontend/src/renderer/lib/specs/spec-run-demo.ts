// Fork addition (Specs): made-up runs for previews and tests. The code is real, taken from this project;
import DEMO from "./spec-run-demo.json";
import type { SpecRunEvent } from "./spec-run";

const NAMES = ["Lead", "Writer 2", "Writer 3", "Writer 4"];
const READ_MS = 2300;
export const FILES_IN_PROJECT = 1840;

export const DEMO_TROUBLES = ["none", "slow", "quiet", "you", "limit", "lost", "skipped", "offline", "failed", "nothing", "big"] as const;
export type DemoTrouble = (typeof DEMO_TROUBLES)[number];

interface DemoFeature {
	id: string;
	title: string;
	text: string[];
	files: Array<{ path: string; lines: string[] }>;
}

function many(count: number): DemoFeature[] {
	return Array.from({ length: count }, (_, i) => {
		const feature = DEMO[i % DEMO.length]!;
		const round = Math.floor(i / DEMO.length);
		if (round === 0) return feature;
		return {
			...feature,
			id: `${feature.id}-${round}`,
			title: `${feature.title}, part ${round + 1}`,
			files: feature.files.map((file) => ({ ...file, path: file.path.replace(".go", `_${round + 1}.go`) })),
		};
	});
}

function plainRun(agents: number, features: readonly DemoFeature[], speed: number): SpecRunEvent[] {
	const events: SpecRunEvent[] = [];
	const team = NAMES.slice(0, agents).map((name, i) => ({ id: `a${i + 1}`, name, at: 700 + i * 650 }));
	for (const agent of team) events.push({ at: agent.at, type: "agentJoined", agentId: agent.id, name: agent.name });

	features.forEach((feature, i) => {
		const agent = team.reduce((a, b) => (b.at < a.at ? b : a));
		const { id: agentId } = agent;
		const featureId = feature.id;
		const files = feature.files.slice(0, i === 0 ? 2 : i === 2 ? 1 : 3);
		files.forEach((file, n) => {
			events.push({ at: agent.at + n * READ_MS * speed, type: "fileRead", agentId, path: file.path, lines: file.lines });
		});
		events.push({ at: agent.at + (900 + (i % 3) * 200) * speed, type: "featureFound", featureId, title: feature.title });
		let at = agent.at + files.length * READ_MS * speed;
		events.push({ at, type: "writingStarted", featureId, agentId, sources: files.map((f) => f.path) });
		feature.text.forEach((line, n) => {
			for (const part of (n ? `\n${line}` : line).match(/[\s\S]{1,17}/g) ?? []) {
				at += (330 + ((part.charCodeAt(0) * 13) % 160)) * speed;
				events.push({ at, type: "textWritten", featureId, text: part });
			}
			at += 500 * speed;
		});
		at += 900 * speed;
		events.push({ at, type: "featureWritten", featureId, rules: feature.text.length - 1 });
		agent.at = at + 250 * speed;
	});
	return inOrder(events);
}

const inOrder = (events: readonly SpecRunEvent[]) => [...events].sort((a, b) => a.at - b.at);

function ownerOf(events: readonly SpecRunEvent[]) {
	const writer = new Map<string, string>();
	for (const e of events) if (e.type === "writingStarted") writer.set(e.featureId, e.agentId);
	return (e: SpecRunEvent) => ("agentId" in e ? e.agentId : "featureId" in e ? writer.get(e.featureId) : undefined);
}

function hold(events: readonly SpecRunEvent[], from: number, wait: number, agentId?: string): SpecRunEvent[] {
	const owner = ownerOf(events);
	return events.map((e) => (e.at >= from && (!agentId || owner(e) === agentId) ? { ...e, at: e.at + wait } : e));
}

function trouble(events: SpecRunEvent[], kind: DemoTrouble): SpecRunEvent[] {
	const agentIds = events.flatMap((e) => (e.type === "agentJoined" ? [e.agentId] : []));
	const one = agentIds[1] ?? agentIds[0]!;
	const reads = (agentId: string, after: number) => events.find((e) => e.type === "fileRead" && e.agentId === agentId && e.at > after)!;
	switch (kind) {
		case "slow": {
			const slow = reads(one, 4000);
			if (slow.type !== "fileRead") return events;
			return [...hold(events, slow.at, 9000, one), { ...slow, lines: [] }];
		}
		case "quiet":
			return hold(events, reads(one, 4000).at + 200, 32_000, one);
		case "you": {
			const at = reads(one, 4000).at + 900;
			return [...hold(events, at, 14_000, one), { at, type: "agentWaiting", agentId: one, reason: "you" }, { at: at + 13_600, type: "agentResumed", agentId: one }];
		}
		case "limit": {
			const at = 9500;
			const until = at + 14_000;
			return [
				...hold(events, at, 14_600),
				...agentIds.flatMap((agentId, i): SpecRunEvent[] => [
					{ at: at + i * 350, type: "agentWaiting", agentId, reason: "limit", until },
					{ at: until + i * 200, type: "agentResumed", agentId },
				]),
			];
		}
		case "lost": {
			const owner = ownerOf(events);
			const start = events.find((e) => e.type === "writingStarted" && e.agentId === one)!;
			const at = start.at + 2600;
			const next = "a9";
			const kept = events.filter((e) => owner(e) !== one || e.at < at);
			const again = events
				.filter((e) => owner(e) === one && e.at >= start.at)
				.map((e) => ({ ...e, ...("agentId" in e ? { agentId: next } : {}), at: e.at + 6500 }) as SpecRunEvent);
			return [...kept, { at, type: "agentLost", agentId: one }, { at: at + 2500, type: "agentJoined", agentId: next, name: `Writer ${agentIds.length + 1}` }, ...again];
		}
		case "skipped": {
			const bad = [
				{ agentId: agentIds[0]!, path: "backend/internal/httpd/apispec/openapi.gen.go" },
				{ agentId: one, path: "backend/internal/codemap/testdata/large.bin" },
			];
			let out = events;
			for (const { agentId, path } of bad) {
				const { at } = reads(agentId, 3000);
				out = [...hold(out, at, 2600, agentId), { at, type: "fileRead", agentId, path, lines: [] }, { at: at + 1500, type: "fileSkipped", agentId, path }];
			}
			const featureId = "chat";
			const ends = out.find((e) => e.type === "featureWritten" && e.featureId === featureId);
			return ends ? out.map((e) => (e === ends ? { at: e.at, type: "featureFailed", featureId } : e)) : out;
		}
		case "offline": {
			const [from, to] = [9000, 18_000];
			return [
				...events.map((e, i) => (e.at >= from && e.at < to ? { ...e, at: to + i * 0.001 } : e)),
				{ at: from, type: "connection", lost: true },
				{ at: to - 1, type: "connection", lost: false },
			];
		}
		case "failed":
			return [...events.filter((e) => e.at < 14_000), { at: 14_000, type: "failed", message: "The agent is signed out. Sign in and start again." }];
		case "nothing":
			return events.filter((e) => e.at < 9000 && (e.type === "agentJoined" || e.type === "fileRead"));
		default:
			return events;
	}
}

export function demoRun(agents: number, kind: DemoTrouble = "none"): SpecRunEvent[] {
	const big = kind === "big";
	const features = big ? many(60) : agents === 1 ? DEMO.slice(0, 6) : DEMO;
	const events = inOrder(trouble(plainRun(agents, features, big ? 0.45 : 1), kind));
	const failed = events.at(-1)!.type === "failed";
	const end = events.at(-1)!.at + (failed ? 0 : 1500);
	const still = (from: number, to: number) => !events.some((e) => e.at > from && e.at <= to);

	let tokens = 0;
	const usage: SpecRunEvent[] = [];
	for (let at = 1500; at < end; at += 1000) {
		if (still(at - 1000, at)) continue;
		const reads = events.filter((e) => e.type === "fileRead" && e.at > at - 1000 && e.at <= at).length;
		tokens += 1300 + reads * 6400 + (at % 7) * 120;
		usage.push({ at, type: "usage", tokens, costUsd: tokens * 0.0000044 });
	}
	const all: SpecRunEvent[] = [{ at: 0, type: "started", filesFound: big ? 14_200 : FILES_IN_PROJECT }, ...inOrder([...events, ...usage])];
	return failed ? all : [...all, { at: end, type: "finished" }];
}
