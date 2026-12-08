// Fork addition (Crew): a long soak of the Studio floor on the preview's fake
// crew engine. Off unless AO_SOAK=1, and untagged, so the usual runs never pick
// it up. It plays seeded rounds of 0 to 4 open jobs (plans, approvals,
// kickoffs, handoffs, @mentions, done and cancelled jobs) with random gaps,
// custom crews saved through the engine the Settings screen uses, the window
// hidden and shown, and reduced motion on and off. It watches for console and
// page errors, JS heap and DOM growth, WebGL resources left behind, a floor
// that never settles or settles on an old picture, and frame times.
//
// Run it on the production renderer: the dev server's Fast Refresh keeps every
// unmounted react-three-fiber root (and its renderer) alive, which would read
// as a leak here. With the repo's Playwright config:
//   AO_SOAK=1 AO_PERF_PRODUCTION=1 AO_PERF_APP=1 npx playwright test e2e/crew-studio-soak.spec.ts
// (AO_PERF_BUILD_DIR=dir puts the build there instead of the system's temp folder.)
// The heap check needs four round ends after the warm-up: a run much under
// 15 minutes passes without judging the heap.
//
//   AO_SOAK=1             runs it
//   AO_SOAK_MINUTES=30    its length (default 30)
//   AO_SOAK_SEED=123      replays a run's choices (timing still varies)
//   AO_SOAK_OUT=dir       where soak-results.json goes (default: the test's output dir)
//   AO_SOAK_WARMUP=5      minutes of samples left out of the growth checks (default 5)
//   AO_SOAK_ROUND_S=180   the longest round, in seconds; a round's end samples the heap (default 180)
//   AO_SOAK_DEV=1         runs on the dev server anyway
//   AO_SOAK_IDLE=1        a control run: the same rounds and samples with no engine actions
//   AO_SOAK_INJECT=console,heap,gl,stuck   plants one fault of each kind, to prove the checks fire
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CDPSession, expect, test } from "@playwright/test";
import type { CrewFake } from "../src/renderer/lib/crew/crew-fake";
import { BOT_CHARACTERS, botLookToken, nextBotColor, parseBotLook } from "../src/renderer/lib/bot-palette";
import type { CrewMember } from "../src/renderer/types/crew";
import boards from "../src/renderer/lib/studio/floor-boards.json";
import { installFakeAgent } from "./support/fake-bridge";

/** Members with a lounge spot of their own; everyone else idle in the lounge shares its free spots. */
const OWN_LOUNGE_SPOT = new Set(Object.keys(boards.lounge.own));
const FREE_LOUNGE_SPOTS = boards.lounge.free.length;

const projectId = "notes-app";
const enabled = process.env.AO_SOAK === "1";
const minutes = Number(process.env.AO_SOAK_MINUTES ?? 30);
const seed = Number(process.env.AO_SOAK_SEED ?? Math.floor(Math.random() * 2 ** 31));
const idle = process.env.AO_SOAK_IDLE === "1";
/** A round lasts between a third of this and all of it, in seconds. */
const roundS = Number(process.env.AO_SOAK_ROUND_S ?? 180);
const inject = new Set((process.env.AO_SOAK_INJECT ?? "").split(",").filter(Boolean));

/** The crew screens poll jobs and rooms every 1.5 s; the floor waits for its rooms to catch up with its jobs. */
const POLL_MS = 1_500;
/**
 * The longest single playback, estimated from the player's timings: three
 * planes (3.6 s), a ship's hold (1.8 s), a kickoff (1.2 s), an island going and
 * one coming up (1.2 s), and a walk across the whole floor (about 25 cells at
 * 0.5 s a cell, 12.5 s) played one after another: about 20 s.
 */
const LONGEST_PLAYBACK_MS = 20_300;
/**
 * After the engine goes quiet the floor may be part-way through one playback
 * and then play one more from there, after a poll of jobs and one of rooms.
 */
const SETTLE_DEADLINE_MS = 2 * POLL_MS + 2 * LONGEST_PLAYBACK_MS + 1_400;
/**
 * The floor marks its stage while a playback plays (a long walk changes no
 * HTML: walkers' tags hide until they sit); once it isn't playing, 3 s with no
 * change means it came to rest.
 */
const STILL_MS = 3_000;
/** The floor can't have read the last change before a poll of jobs and one of rooms. */
const MIN_QUIET_MS = 2 * POLL_MS + 1_000;
/** The members query reads again on a new Studio only when its data is older than the app's 10 s stale time. */
const MEMBERS_STALE_MS = 10_500;
/** Heap and DOM samples in the first minutes hold the app's warm-up (lazy chunks, compiled code, caches). */
const WARMUP_MS = Number(process.env.AO_SOAK_WARMUP ?? 5) * 60_000;

/** Console errors and warnings the preview always prints, by text and source. Each is listed in the report. */
const KNOWN: Array<{ name: string; type: "error" | "warning"; text: RegExp; url?: RegExp }> = [
	{ name: "notifications stream 502", type: "error", text: /^Failed to load resource: the server responded with a status of 502/, url: /\/api\/v1\/notifications\/stream/ },
	{ name: "cloud-billing query", type: "error", text: /cloud-billing/ },
	{ name: "font preload", type: "warning", text: /was preloaded using link preload but not used/ },
	{ name: "THREE.Clock deprecation", type: "warning", text: /^THREE\.Clock: This module has been deprecated/ },
	// Seen here but not on the known list: the preview's daemon calls go to a daemon that isn't running.
	{ name: "daemon not running (unlisted)", type: "error", text: /^Failed to load resource: net::ERR_CONNECTION_REFUSED$/, url: /^http:\/\/127\.0\.0\.1:8080\/api\/v1\// },
	// Seen here but not on the known list: a worktree whose node_modules links into another checkout serves fonts outside Vite's allowed folders.
	{ name: "font outside Vite's allowed folders (unlisted, this machine)", type: "error", text: /^Failed to load resource: the server responded with a status of 403/, url: /\/@fs\/.*\/node_modules\/@fontsource-variable\/.*\.woff2$/ },
	// Seen here but not on the known list: the spec's project route answers a shape the project query reads as undefined.
	{ name: "project query returns undefined (unlisted)", type: "error", text: /^Query data cannot be undefined\. .*Affected query key: \["project","notes-app"\]$/ },
];

type Failure = { atS: number; round: number; action: number; kind: string; detail: string };
type JobView = { id: string; title: string; phase: string; pen?: string; createdAt: string };
type Snapshot = { jobs: JobView[]; members: Array<{ id: string; name: string; role: string }> };
type GlCount = { textures: number; buffers: number; vertexArrays: number; programs: number; framebuffers: number };
type Sample = {
	atS: number;
	round: number;
	canonical: boolean;
	heapMB: number;
	/** Elements in the page's own document. */
	attached: number;
	/** Chrome's count of live nodes, which takes in the documents of cached SVG images (each floor picture is one): reported, not judged. */
	nodes: number;
	listeners: number;
	documents: number;
	renderers: Array<{ geometries: number; textures: number; programs: number; connected: boolean }>;
	gl: GlCount;
	contextsLostOnScreen: number;
	canvases: number;
};

/** What the page keeps for the soak: watchers set up before the app loads, so no app code changes. */
/** What three's WebGLRenderer offers that the soak reads. */
interface Renderer {
	info: { memory: { geometries: number; textures: number }; programs?: unknown[] };
	domElement: HTMLCanvasElement;
	getContext(): WebGLRenderingContext;
}

interface SoakPage {
	renderers: Array<WeakRef<Renderer>>;
	contexts: Array<WeakRef<WebGLRenderingContext>>;
	counts: WeakMap<object, GlCount>;
	lostOnScreen: number;
	lostOffScreen: number;
	frames: Float32Array;
	moving: Uint8Array;
	frameCount: number;
	paused: boolean;
	lastFloorMutation: number;
	lastMutated: string[];
	tagMoved: Record<string, number>;
	hidden: boolean;
	setHidden(hidden: boolean): void;
}

declare global {
	interface Window {
		__soak?: SoakPage;
		__soakLeak?: number[][];
	}
}

/** A small seeded random source (mulberry32), so a run's choices replay from its seed. */
function random(start: number) {
	let state = start >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return {
		next,
		int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
		pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
		chance: (p: number) => next() < p,
	};
}

/** Installed before the app loads: the renderer through three's devtools hook, WebGL objects per context, frame times, and when the floor's DOM last changed. */
function watchPage() {
	localStorage.setItem("ao.crew", "1");
	localStorage.setItem("ao.crew.autoplay", "0");
	const soak: SoakPage = {
		renderers: [],
		contexts: [],
		counts: new WeakMap(),
		lostOnScreen: 0,
		lostOffScreen: 0,
		frames: new Float32Array(1 << 16),
		moving: new Uint8Array(1 << 16),
		frameCount: 0,
		paused: false,
		lastFloorMutation: 0,
		lastMutated: [],
		tagMoved: {},
		hidden: false,
		setHidden(hidden) {
			soak.hidden = hidden;
			if (hidden) {
				Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
				Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
			} else {
				delete (document as unknown as Record<string, unknown>).hidden;
				delete (document as unknown as Record<string, unknown>).visibilityState;
			}
			document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
		},
	};
	window.__soak = soak;

	// three announces each renderer to its devtools; held weakly, so the soak keeps none alive.
	const devtools = new EventTarget();
	devtools.addEventListener("observe", (event) => {
		const detail = (event as CustomEvent).detail as Renderer | undefined;
		if (detail?.info?.memory && detail.domElement) soak.renderers.push(new WeakRef(detail));
	});
	(window as unknown as { __THREE_DEVTOOLS__: EventTarget }).__THREE_DEVTOOLS__ = devtools;

	// Live WebGL objects per context, as a cross-check of three's own count.
	const kinds: Array<[keyof GlCount, string, string]> = [
		["textures", "createTexture", "deleteTexture"],
		["buffers", "createBuffer", "deleteBuffer"],
		["vertexArrays", "createVertexArray", "deleteVertexArray"],
		["programs", "createProgram", "deleteProgram"],
		["framebuffers", "createFramebuffer", "deleteFramebuffer"],
	];
	const live = new WeakSet<object>();
	const countsOf = (context: object) => {
		let counts = soak.counts.get(context);
		if (!counts) {
			counts = { textures: 0, buffers: 0, vertexArrays: 0, programs: 0, framebuffers: 0 };
			soak.counts.set(context, counts);
			soak.contexts.push(new WeakRef(context as WebGLRenderingContext));
		}
		return counts;
	};
	for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
		const methods = proto as unknown as Record<string, (...args: unknown[]) => unknown>;
		for (const [kind, create, remove] of kinds) {
			const made = methods[create];
			const gone = methods[remove];
			if (!made || !gone) continue;
			methods[create] = function (this: object, ...args: unknown[]) {
				const object = made.apply(this, args);
				if (object && typeof object === "object") {
					live.add(object);
					countsOf(this)[kind] += 1;
				}
				return object;
			};
			methods[remove] = function (this: object, ...args: unknown[]) {
				const object = args[0];
				if (object && typeof object === "object" && live.has(object)) {
					live.delete(object);
					countsOf(this)[kind] -= 1;
				}
				return gone.apply(this, args);
			};
		}
	}
	window.addEventListener("webglcontextlost", (event) => {
		if ((event.target as HTMLCanvasElement).isConnected) soak.lostOnScreen += 1;
		else soak.lostOffScreen += 1;
	}, true);

	// When the floor's DOM last changed, and when each name tag last moved. Its loops are CSS and WebGL, which change no DOM.
	const STAGE = '[data-testid="studio-floor-stage"]';
	new MutationObserver((records) => {
		for (const record of records) {
			const element = record.target instanceof Element ? record.target : record.target.parentElement;
			if (!element?.closest(STAGE)) continue;
			const now = performance.now();
			soak.lastFloorMutation = now;
			const tag = element.getAttribute("data-floor-tag");
			if (record.type === "attributes" && record.attributeName === "style" && tag) soak.tagMoved[tag] = now;
			if (soak.lastMutated.length >= 6) soak.lastMutated.shift();
			soak.lastMutated.push(`${record.type} ${element.tagName.toLowerCase()}${tag ? `[tag=${tag}]` : ""}${element.className && typeof element.className === "string" ? `.${element.className.split(" ")[0]}` : ""}`);
		}
	}).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

	// Frame intervals, while shown and not paused for a forced GC; each marked by whether the floor moved in the last 100 ms.
	let last = 0;
	const frame = (now: number) => {
		if (last && !soak.paused && !soak.hidden && soak.frameCount < soak.frames.length) {
			soak.frames[soak.frameCount] = now - last;
			soak.moving[soak.frameCount] = now - soak.lastFloorMutation < 100 ? 1 : 0;
			soak.frameCount += 1;
		}
		last = now;
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

function median(values: readonly number[]): number {
	return quantile(values, 0.5);
}

function quantile(values: readonly number[], q: number): number {
	if (values.length === 0) return Number.NaN;
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** Least-squares slope of y over x. */
function slope(points: ReadonlyArray<[number, number]>): number {
	const n = points.length;
	const mx = points.reduce((sum, [x]) => sum + x, 0) / n;
	const my = points.reduce((sum, [, y]) => sum + y, 0) / n;
	const sxx = points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
	return sxx === 0 ? 0 : points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / sxx;
}

/** Steady growth: a rising trend and the last samples' floor above the first ones'. */
function growth(points: ReadonlyArray<[number, number]>): { perMinute: number; rise: number } {
	if (points.length < 4) return { perMinute: 0, rise: 0 };
	const third = Math.max(1, Math.floor(points.length / 3));
	const first = Math.min(...points.slice(0, third).map(([, y]) => y));
	const last = Math.min(...points.slice(-third).map(([, y]) => y));
	return { perMinute: slope(points.map(([x, y]) => [x / 60, y])), rise: last - first };
}

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

test.describe("Studio floor soak", () => {
	test.skip(!enabled, "a long run: set AO_SOAK=1");

	test("the floor stays correct, steady and smooth through long varied runs", async ({ page }, testInfo) => {
		test.setTimeout((minutes + 6) * 60_000);
		const rng = random(seed);
		const outDir = process.env.AO_SOAK_OUT ?? testInfo.outputPath();
		mkdirSync(outDir, { recursive: true });
		const started = Date.now();
		const elapsedS = () => (Date.now() - started) / 1000;
		const failures: Failure[] = [];
		const samples: Sample[] = [];
		const settles: Array<{ atS: number; ms: number; why: string }> = [];
		type OnScreenGl = { textures: number; geometries: number; rawTextures: number; rawBuffers: number };
		const glPairs: Array<{ atS: number; round: number; kept: OnScreenGl; fresh: OnScreenGl }> = [];
		const frameMinutes: Array<{ atS: number; count: number; medianMs: number; p95Ms: number; over20: number }> = [];
		const allFrames: number[] = [];
		const movingFrames: number[] = [];
		const seen = new Map<string, number>();
		const unknownWarnings = new Map<string, number>();
		const log: string[] = [];
		const counters = { rounds: 0, actions: 0, jobsCreated: 0, approvals: 0, steps: 0, beats: 0, mentions: 0, done: 0, cancels: 0, cancelsMidWalk: 0, memberAdds: 0, memberImports: 0, memberRemovals: 0, remounts: 0, hides: 0, reducedMotion: 0, settleChecks: 0, maxOpenJobs: 0, inChip: 0 };
		let round = 0;
		let action = 0;
		let onBoard = false;
		let reduced = false;
		const fail = (kind: string, detail: string) => {
			failures.push({ atS: Math.round(elapsedS()), round, action, kind, detail });
			log.push(`${elapsedS().toFixed(1)} FAIL ${kind}: ${detail}`);
		};
		const note = (line: string) => {
			if (log.length < 20_000) log.push(`${elapsedS().toFixed(1)} r${round} a${action} ${line}`);
		};

		page.on("console", (message) => {
			const type = message.type();
			// Console arguments are handles that would keep page objects alive.
			for (const handle of message.args()) void handle.dispose().catch(() => undefined);
			if (type !== "error" && type !== "warning") return;
			const text = message.text();
			const url = message.location().url;
			const known = KNOWN.find((item) => item.type === type && item.text.test(text) && (!item.url || item.url.test(url)));
			if (known) {
				seen.set(known.name, (seen.get(known.name) ?? 0) + 1);
				return;
			}
			if (type === "error") fail("console error", `${text} @ ${url}`);
			else if (/webgl|context lost|GL_|too many active/i.test(text)) fail("WebGL warning", `${text} @ ${url}`);
			else unknownWarnings.set(text.slice(0, 200), (unknownWarnings.get(text.slice(0, 200)) ?? 0) + 1);
		});
		page.on("pageerror", (error) => fail("page error", `${error.name}: ${error.message}`));
		page.on("crash", () => fail("page crash", "the renderer process crashed"));

		await page.addInitScript(watchPage);
		await installFakeAgent(page, { projectId, projectName: projectId, expandProject: true, workers: [] });
		await page.route(`**/api/v1/projects/${projectId}`, (route) => route.fulfill({
			json: { project: { id: projectId, name: projectId, path: "/Users/me/code/notes-app", kind: "single_repo", folderMissing: false, defaultBranch: "main", config: {} } },
		}));
		const cdp: CDPSession = await page.context().newCDPSession(page);
		await page.goto(`/#/projects/${projectId}/studio`);
		const devServer = await page.evaluate(() => "__registerBeforePerformReactRefresh" in window);
		expect(devServer && process.env.AO_SOAK_DEV !== "1", "the soak measures the production renderer: set AO_PERF_PRODUCTION=1 AO_PERF_APP=1 (or AO_SOAK_DEV=1)").toBe(false);
		const stage = page.getByTestId("studio-floor-stage");
		await expect(stage.locator("canvas")).toHaveCount(1);
		await page.waitForFunction(() => "__aoCrewFake" in window);

		// The engine, through the same fake the Settings screen's client forwards to.
		type Fake = CrewFake;
		const engine = {
			snapshot: () => page.evaluate(async (id): Promise<Snapshot> => {
				const fake = (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake;
				const jobs = await fake.listJobs(id);
				const members = await fake.listMembers(id);
				return {
					jobs: jobs.map((job) => ({ id: job.id, title: job.title, phase: job.phase, pen: job.pen, createdAt: job.createdAt })),
					members: members.map((member) => ({ id: member.id, name: member.name, role: member.role })),
				};
			}, projectId),
			create: (text: string) => page.evaluate(async ([id, request]) => (await (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.createJob(id, request)).id, [projectId, text] as const),
			approve: (jobId: string) => page.evaluate(async (job) => { await (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.approvePlan(job); }, jobId),
			step: (count: number) => page.evaluate((n) => (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.step(n), count),
			post: (jobId: string, text: string, mentions: string[]) => page.evaluate(async ([job, body, ids]) => { await (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.post(job, body, ids); }, [jobId, text, mentions] as const),
			cancel: (jobId: string) => page.evaluate((job) => (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.cancelJob(job), jobId),
			clear: () => page.evaluate(() => (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.setScenario("empty")),
			members: () => page.evaluate((id) => (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.listMembers(id), projectId),
			saveMembers: (members: CrewMember[]) => page.evaluate(async ([id, next]) => { await (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.saveMembers(id, next); }, [projectId, members] as const),
			importMember: (path: string, look: string) => page.evaluate(async ([id, file, chosen]) => { await (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.importMember(id, file, chosen); }, [projectId, path, look] as const),
		};
		const defaults = await engine.members();
		let customs = 0;

		const pageNow = () => page.evaluate(() => performance.now());
		const pause = (ms: number) => page.waitForTimeout(ms);
		/** A gap between steps: most shorter than a poll and a playback, so changes land mid-move. */
		const gap = () => pause(rng.chance(0.55) ? rng.int(100, 1_500) : rng.chance(0.75) ? rng.int(1_500, 5_000) : rng.int(5_000, 12_000));
		const open = (snapshot: Snapshot) => snapshot.jobs.filter((job) => ["planning", "awaiting_approval", "running"].includes(job.phase));

		/** Leaves Studio for the board and comes back, by default once the members query would read again; the engine keeps moving meanwhile unless `still`. */
		async function remount(why: string, whileAway?: () => Promise<void>, { awayMs = MEMBERS_STALE_MS, still = false } = {}) {
			counters.remounts += 1;
			note(`remount: ${why}`);
			await page.locator("body").press("Escape");
			await expect(page.getByTestId("studio-button")).toBeVisible();
			onBoard = true;
			const back = Date.now() + awayMs;
			await whileAway?.();
			while (Date.now() < back) {
				if (!idle && !still && rng.chance(0.5)) await doStep();
				await pause(Math.min(back - Date.now(), rng.int(300, 2_500)) || 1);
			}
			await page.getByTestId("studio-button").click();
			await expect(stage.locator("canvas")).toHaveCount(1);
			onBoard = false;
		}

		async function doStep() {
			const count = rng.chance(0.8) ? 1 : rng.int(2, 3);
			const before = await engine.snapshot();
			await engine.step(count);
			counters.steps += 1;
			counters.beats += count;
			const after = await engine.snapshot();
			for (const job of after.jobs) if (job.phase === "done" && before.jobs.find((old) => old.id === job.id)?.phase !== "done") counters.done += 1;
			note(`step ${count}`);
		}

		/** Waits for the floor to stop changing, then checks it shows what the engine holds. Returns how long it took after the engine went quiet. */
		async function settle(why: string): Promise<void> {
			counters.settleChecks += 1;
			const quiet = await pageNow();
			for (;;) {
				const { now, last, planes, playing, mutated } = await page.evaluate(() => ({
					now: performance.now(),
					playing: !!document.querySelector("[data-floor-playing]"),
					last: window.__soak!.lastFloorMutation,
					planes: document.querySelectorAll("[data-floor-plane]").length,
					mutated: window.__soak!.lastMutated.join(", "),
				}));
				if (now - quiet >= MIN_QUIET_MS && now - last >= STILL_MS && planes === 0 && !playing) {
					const ms = Math.max(0, Math.round(last - quiet));
					settles.push({ atS: Math.round(elapsedS()), ms, why });
					if (ms > SETTLE_DEADLINE_MS) fail("slow settle", `${why}: the floor last changed ${ms} ms after the engine went quiet (limit ${SETTLE_DEADLINE_MS} ms)`);
					break;
				}
				if (now - quiet > SETTLE_DEADLINE_MS + STILL_MS) {
					fail("never settled", `${why}: still changing ${Math.round(now - quiet)} ms after the engine went quiet; planes ${planes}; playing ${playing}; last changes: ${mutated}`);
					return;
				}
				await pause(250);
			}
			await caughtUp(why);
		}

		/**
		 * The settled floor against the engine. When it is behind, a picture of it, then the same check every
		 * 2 s for up to a minute, so the report says whether the floor was slow or stuck.
		 */
		async function caughtUp(why: string) {
			const { problems, inChip } = await behind();
			if (inChip > 0) counters.inChip += 1;
			if (problems.length === 0) return;
			const shot = `behind-${counters.settleChecks}.png`;
			await page.screenshot({ path: join(outDir, shot) });
			let later = "still behind a minute later";
			for (let waited = 2; waited <= 60; waited += 2) {
				await pause(2000);
				if ((await behind()).problems.length === 0) {
					later = `caught up ${waited} s later`;
					break;
				}
			}
			fail("floor behind the engine", `${why}: ${problems.join("; ")} (${later}; ${shot})`);
		}

		/** What the floor's HTML (which shows the floor the player last moved to) gets wrong against the engine's jobs and crew. */
		async function behind(): Promise<{ problems: string[]; inChip: number }> {
			const snapshot = await engine.snapshot();
			const shown = await page.evaluate(() => {
				const root = document.querySelector('[data-testid="studio-floor-stage"]');
				const tags = [...(root?.querySelectorAll("[data-floor-tag]") ?? [])];
				const labels = [...(root?.querySelectorAll(".studio-job-label") ?? [])].map((label) => ({
					title: label.querySelector(".studio-job-label-title")?.textContent ?? "",
					sub: label.querySelector(".studio-job-label-sub")?.textContent ?? "",
					island: !!label.querySelector(".studio-job-label-branch"),
				}));
				return {
					canvases: root?.querySelectorAll("canvas").length ?? 0,
					tags: tags.map((tag) => tag.getAttribute("data-floor-tag") ?? ""),
					// The screen-reader list says where the floor puts each member.
					places: [...document.querySelectorAll('[data-testid="studio-floor"] ul li')].map((item) => item.textContent ?? ""),
					pens: tags.filter((tag) => tag.querySelector(".studio-tag-pen")).map((tag) => tag.getAttribute("data-floor-tag") ?? ""),
					// Members the lounge has no spot for: their faces in the chip by the lounge.
					chip: root?.querySelectorAll(".studio-chip [data-crew-face]").length ?? 0,
					labels,
				};
			});
			const problems: string[] = [];
			if (shown.canvases !== 1) problems.push(`${shown.canvases} canvases on the floor`);
			const memberIds = snapshot.members.map((member) => member.id);
			const extra = shown.tags.filter((id) => !memberIds.includes(id));
			const missing = memberIds.filter((id) => !shown.tags.includes(id));
			// The layout has no spot for an idle lounger once those without a spot of their own outnumber the free ones:
			// those show as faces in the lounge's chip, with no tag.
			const loungers = snapshot.members.filter((member) => shown.places.includes(`${member.name}, in the lounge`)).map((member) => member.id);
			const crowded = loungers.filter((id) => !OWN_LOUNGE_SPOT.has(id)).length > FREE_LOUNGE_SPOTS;
			const inChip = missing.filter((id) => crowded && loungers.includes(id));
			const unexplained = missing.filter((id) => !inChip.includes(id));
			if (extra.length > 0 || unexplained.length > 0) problems.push(`tags ${JSON.stringify([...shown.tags].sort())} for crew ${JSON.stringify([...memberIds].sort())}`);
			if (shown.chip !== inChip.length) problems.push(`${shown.chip} faces in the lounge's chip for ${inChip.length} members without a spot (${inChip.join(", ")})`);
			const running = snapshot.jobs.filter((job) => job.phase === "running");
			const islands = shown.labels.filter((label) => label.island);
			for (const label of islands) if (!running.some((job) => job.title === label.title)) problems.push(`an island for "${label.title}", which isn't running`);
			if (running.length > 0 && islands.length === 0) problems.push(`no island for ${running.length} running jobs`);
			const waiting = snapshot.jobs.filter((job) => job.phase === "planning" || job.phase === "awaiting_approval");
			const newest = waiting.reduce((max, job) => (job.createdAt > max ? job.createdAt : max), "");
			const roomJobs = waiting.filter((job) => job.createdAt === newest);
			const rooms = shown.labels.filter((label) => !label.island);
			if (roomJobs.length === 0 && rooms.length > 0) problems.push(`a room label "${rooms[0].title}" with no plan in the works`);
			if (roomJobs.length > 0) {
				const room = rooms[0];
				const match = room && roomJobs.find((job) => job.title === room.title);
				if (!match) problems.push(`room label ${room ? `"${room.title}"` : "missing"}, expected "${roomJobs[0].title}"`);
				else if (room.sub !== (match.phase === "planning" ? "Planning" : "Plan ready")) problems.push(`room label says "${room.sub}" for a job ${match.phase}`);
			}
			const holders = new Set(running.flatMap((job) => (job.pen ? [job.pen] : [])));
			for (const pen of shown.pens) if (!holders.has(pen)) problems.push(`${pen} shows the pen but holds none`);
			return { problems, inChip: inChip.length };
		}

		async function gc() {
			await page.evaluate(() => { window.__soak!.paused = true; });
			await cdp.send("HeapProfiler.collectGarbage");
			await cdp.send("HeapProfiler.collectGarbage");
			await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
			await page.evaluate(() => { window.__soak!.paused = false; });
		}

		async function sample(canonical: boolean) {
			if (inject.has("heap")) await page.evaluate(() => { (window.__soakLeak ??= []).push(new Array(262_144).fill(Math.random())); });
			await gc();
			const heap = await cdp.send("Runtime.getHeapUsage");
			const dom = await cdp.send("Memory.getDOMCounters");
			const gl = await page.evaluate(() => {
				const soak = window.__soak!;
				const renderers = soak.renderers.flatMap((ref) => {
					const renderer = ref.deref();
					return renderer ? [{ geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs?.length ?? 0, connected: renderer.domElement.isConnected }] : [];
				});
				const total = { textures: 0, buffers: 0, vertexArrays: 0, programs: 0, framebuffers: 0 };
				for (const ref of soak.contexts) {
					const context = ref.deref();
					if (!context || context.isContextLost() || !(context.canvas as HTMLCanvasElement).isConnected) continue;
					const counts = soak.counts.get(context)!;
					for (const key of Object.keys(total) as Array<keyof typeof total>) total[key] += counts[key];
				}
				return { renderers, total, lostOnScreen: soak.lostOnScreen, canvases: document.querySelectorAll("canvas").length, attached: document.getElementsByTagName("*").length };
			});
			const entry: Sample = {
				atS: Math.round(elapsedS()), round, canonical, heapMB: heap.usedSize / 2 ** 20, attached: gl.attached, nodes: dom.nodes, listeners: dom.jsEventListeners, documents: dom.documents,
				renderers: gl.renderers, gl: gl.total, contextsLostOnScreen: gl.lostOnScreen, canvases: gl.canvases,
			};
			samples.push(entry);
			if (gl.lostOnScreen > 0 && !failures.some((item) => item.kind === "WebGL context lost")) fail("WebGL context lost", `${gl.lostOnScreen} contexts lost while on screen`);
			note(`sample${canonical ? " (canonical)" : ""}: heap ${entry.heapMB.toFixed(1)} MB, elements ${entry.attached}, nodes ${entry.nodes} in ${entry.documents} documents, renderers ${JSON.stringify(entry.renderers)}, gl ${JSON.stringify(entry.gl)}`);
		}

		async function drainFrames() {
			const { frames, moving } = await page.evaluate(() => {
				const soak = window.__soak!;
				const out = { frames: Array.from(soak.frames.subarray(0, soak.frameCount)), moving: Array.from(soak.moving.subarray(0, soak.frameCount)) };
				soak.frameCount = 0;
				return out;
			});
			if (frames.length === 0) return;
			for (const [index, ms] of frames.entries()) {
				allFrames.push(ms);
				if (moving[index]) movingFrames.push(ms);
			}
			frameMinutes.push({ atS: Math.round(elapsedS()), count: frames.length, medianMs: median(frames), p95Ms: quantile(frames, 0.95), over20: frames.filter((ms) => ms > 20).length / frames.length });
		}

		function writeResults(final = false) {
			const over = (values: number[]) => (values.length ? values.filter((ms) => ms > 20).length / values.length : Number.NaN);
			const results = {
				seed, minutes, idle, inject: [...inject], elapsedS: Math.round(elapsedS()), final,
				limits: { SETTLE_DEADLINE_MS, STILL_MS, MIN_QUIET_MS, LONGEST_PLAYBACK_MS },
				counters, failures,
				settle: { count: settles.length, maxMs: Math.max(0, ...settles.map((item) => item.ms)), medianMs: median(settles.map((item) => item.ms)), p95Ms: quantile(settles.map((item) => item.ms), 0.95) },
				frames: {
					all: { count: allFrames.length, medianMs: median(allFrames), p95Ms: quantile(allFrames, 0.95), over20: over(allFrames) },
					whileMoving: { count: movingFrames.length, medianMs: median(movingFrames), p95Ms: quantile(movingFrames, 0.95), over20: over(movingFrames) },
					perMinute: frameMinutes,
				},
				knownConsole: Object.fromEntries(seen), unknownWarnings: Object.fromEntries(unknownWarnings),
				samples, glPairs, settles, log: final ? log : log.slice(-200),
			};
			writeFileSync(join(outDir, "soak-results.json"), JSON.stringify(results, null, 1));
			return results;
		}

		let nextMinute = Date.now() + 60_000;
		async function everyMinute() {
			if (Date.now() < nextMinute) return;
			nextMinute += 60_000;
			if (inject.has("console") && frameMinutes.length === 0) await page.evaluate(() => console.error("soak: a planted error"));
			await drainFrames();
			await sample(false);
			writeResults();
		}

		const WORDS = ["login", "search", "export", "sidebar", "billing", "settings", "editor", "upload", "profile", "toolbar"];
		const VERBS = ["Fix", "Add", "Build", "Design", "Test", "Review", "Tidy"];
		/** A request whose words call different members in: design, fix, test, review, a Figma link, or the soak's own members. */
		function request(n: number): string {
			const verb = rng.pick(VERBS);
			const word = rng.pick(WORDS);
			const extra = [rng.chance(0.3) ? " Design: https://www.figma.com/design/EXAMPLE/app?node-id=1-2" : "", rng.chance(0.3) ? " Add a regression test." : "", rng.chance(0.25) ? " Soak it well." : ""].join("");
			return `${verb} the ${word} flow, soak ${n}.${extra}`;
		}

		async function changeCrew() {
			const crew = await engine.members();
			const custom = crew.filter((member) => !defaults.some((item) => item.id === member.id));
			const removable = crew.filter((member) => member.role !== "captain");
			const choice = rng.next();
			if (choice < 0.35 || removable.length <= 1) {
				// Settings' new member: a writer, the next free look, the name typed; some answer to "soak".
				customs += 1;
				const looks = crew.map((member) => member.look);
				const faces = new Set(looks.map((look) => parseBotLook(look).character));
				const face = BOT_CHARACTERS.find((item) => !faces.has(item)) ?? BOT_CHARACTERS[crew.length % BOT_CHARACTERS.length];
				const member: CrewMember = { id: "", name: `Soak ${customs}`, role: "member", look: botLookToken(nextBotColor(looks), face), description: "", instructions: "", callWhen: rng.chance(0.5) ? ["soak"] : [], access: rng.chance(0.7) ? "writes" : "reads" };
				await engine.saveMembers([...crew, member]);
				counters.memberAdds += 1;
				note(`crew: add ${member.name} (${member.access})`);
			} else if (choice < 0.55) {
				const looks = crew.map((member) => member.look);
				const path = rng.pick([".claude/agents/accessibility.md", ".claude/agents/api-designer.md", ".claude/agents/release-notes.md"]);
				await engine.importMember(path, botLookToken(nextBotColor(looks), rng.pick(BOT_CHARACTERS)));
				counters.memberImports += 1;
				note(`crew: import ${path}`);
			} else if (choice < 0.85 && custom.length > 0) {
				const gone = rng.pick(custom);
				await engine.saveMembers(crew.filter((member) => member.id !== gone.id));
				counters.memberRemovals += 1;
				note(`crew: remove ${gone.id}`);
			} else {
				// A default member goes too, on a job or not; the round's end brings the crew back.
				const gone = rng.pick(removable);
				await engine.saveMembers(crew.filter((member) => member.id !== gone.id));
				counters.memberRemovals += 1;
				note(`crew: remove ${gone.id}`);
			}
			await remount("crew changed", gap);
		}

		/** Cancels a running job once one of its members is seen walking, or as it stands after 8 s. */
		async function cancelMidWalk(snapshot: Snapshot) {
			const running = snapshot.jobs.filter((job) => job.phase === "running" || job.phase === "awaiting_approval");
			if (running.length === 0) return;
			const job = rng.pick(running);
			const crew = await page.evaluate(async ([jobId, id]) => {
				const jobs = await (window as unknown as { __aoCrewFake: Fake }).__aoCrewFake.listJobs(id);
				return jobs.find((item) => item.id === jobId)?.seats.filter((seat) => !seat.standby).map((seat) => seat.memberId) ?? [];
			}, [job.id, projectId] as const);
			const since = await pageNow();
			if (job.phase === "awaiting_approval") {
				await engine.approve(job.id);
				counters.approvals += 1;
			} else await doStep();
			let walking = false;
			const until = Date.now() + 8_000;
			while (Date.now() < until) {
				walking = await page.evaluate(([members, after]) => members.some((id) => (window.__soak!.tagMoved[id] ?? 0) > after), [crew, since] as const);
				if (walking) break;
				await pause(50);
			}
			await engine.cancel(job.id);
			counters.cancels += 1;
			if (walking) counters.cancelsMidWalk += 1;
			note(`cancel ${job.id}${walking ? " mid-walk" : " (no walk seen)"}`);
		}

		async function hideAndShow() {
			counters.hides += 1;
			note("hide");
			await page.evaluate(() => window.__soak!.setHidden(true));
			const until = Date.now() + rng.int(1_000, 8_000);
			while (Date.now() < until) {
				if (!idle) await doStep();
				await pause(rng.int(200, 2_000));
			}
			await page.evaluate(() => window.__soak!.setHidden(false));
			note("show");
		}

		async function setReduced(on: boolean) {
			reduced = on;
			if (on) counters.reducedMotion += 1;
			await page.emulateMedia({ reducedMotion: on ? "reduce" : "no-preference" });
			note(`reduced motion ${on ? "on" : "off"}`);
		}

		/** WebGL objects on the Studio on screen: three's count and the raw count on its context. */
		const onScreenGl = () => page.evaluate(() => {
			const soak = window.__soak!;
			const renderer = soak.renderers.map((ref) => ref.deref()).find((item) => item?.domElement.isConnected);
			const context = renderer?.getContext();
			const raw = context ? soak.counts.get(context) : undefined;
			return { textures: renderer?.info.memory.textures ?? -1, geometries: renderer?.info.memory.geometries ?? -1, rawTextures: raw?.textures ?? -1, rawBuffers: raw?.buffers ?? -1 };
		});

		/**
		 * A Studio that has been on screen for a while against a fresh one on the
		 * same floor: what it holds beyond the fresh one was left behind. Each
		 * Studio has its own WebGL context, so only this catches what one keeps
		 * while it stays open.
		 */
		async function sameFloorFresh() {
			for (const job of open(await engine.snapshot())) await engine.cancel(job.id);
			await settle("round end, jobs cancelled");
			if (inject.has("gl")) {
				await page.evaluate(() => {
					const renderer = window.__soak!.renderers.map((ref) => ref.deref()).find((item) => item?.domElement.isConnected);
					const context = renderer?.getContext();
					for (let i = 0; i < 5; i++) context?.createTexture();
				});
			}
			const kept = await onScreenGl();
			await remount("the same floor on a fresh Studio", undefined, { awayMs: 1_500, still: true });
			await settle("the same floor on a fresh Studio");
			const fresh = await onScreenGl();
			glPairs.push({ atS: Math.round(elapsedS()), round, kept, fresh });
			note(`same floor: kept ${JSON.stringify(kept)}, fresh ${JSON.stringify(fresh)}`);
			// A sofa or a standing spot can draw a member in a different pose: a few textures either way are the floor's, more are left behind.
			if (kept.textures - fresh.textures >= 5 || kept.rawTextures - fresh.rawTextures >= 5) {
				fail("WebGL resources kept", `a Studio open since its last mount holds ${kept.textures} textures (${kept.rawTextures} on its context); a fresh one on the same floor ${fresh.textures} (${fresh.rawTextures})`);
			}
		}

		/** The round's end: every job gone and the default crew, on a fresh Studio, settled; then the heap and WebGL are sampled in this same state each round. */
		async function canonical() {
			if (reduced) await setReduced(false);
			await sameFloorFresh();
			await remount("round end", async () => {
				// Jobs go while no room on screen reads them.
				await engine.clear();
				const crew = await engine.members();
				if (JSON.stringify(crew.map((member) => member.id)) !== JSON.stringify(defaults.map((member) => member.id))) await engine.saveMembers(defaults);
				await expect(page.locator("[data-crew-board-card]")).toHaveCount(0, { timeout: 10_000 });
			});
			if (inject.has("stuck") && round === 2) {
				await page.evaluate(() => {
					const stuck = document.createElement("div");
					document.querySelector('[data-testid="studio-floor-stage"]')!.append(stuck);
					setInterval(() => stuck.setAttribute("data-tick", String(performance.now())), 200);
				});
			}
			await settle("round end");
			await sample(true);
		}

		async function playRound() {
			round += 1;
			counters.rounds += 1;
			const target = rng.int(0, 4);
			const ends = Date.now() + rng.int(roundS * 1000 / 3, roundS * 1000);
			note(`round ${round}: up to ${target} open jobs`);
			let reducedUntil = 0;
			while (Date.now() < ends && Date.now() - started < minutes * 60_000) {
				await everyMinute();
				if (reduced && Date.now() > reducedUntil) await setReduced(false);
				if (idle) {
					await gap();
					continue;
				}
				action += 1;
				counters.actions += 1;
				const snapshot = await engine.snapshot();
				const openJobs = open(snapshot);
				counters.maxOpenJobs = Math.max(counters.maxOpenJobs, openJobs.length);
				const awaiting = openJobs.filter((job) => job.phase === "awaiting_approval");
				const live = openJobs.filter((job) => job.phase === "running" || job.phase === "awaiting_approval");
				const roll = rng.next();
				// Jobs finish as the engine steps, so the round tops them up often to keep its count of open ones.
				if (openJobs.length < target && rng.chance(0.3)) {
					counters.jobsCreated += 1;
					const id = await engine.create(request(counters.jobsCreated));
					note(`create ${id}`);
				} else if (roll < 0.2 && awaiting.length > 0) {
					const job = rng.pick(awaiting);
					await engine.approve(job.id);
					counters.approvals += 1;
					note(`approve ${job.id}`);
				} else if (roll < 0.25 && live.length > 0) {
					const job = rng.pick(live);
					const crew = (await engine.members()).filter((member) => member.role !== "captain");
					const to = rng.pick(crew);
					await engine.post(job.id, `@${to.name} a quick check on this, please`, [to.id]);
					counters.mentions += 1;
					note(`mention ${to.id} on ${job.id}`);
				} else if (roll < 0.28 && live.length > 0) {
					await cancelMidWalk(snapshot);
				} else if (roll < 0.31) {
					await changeCrew();
				} else if (roll < 0.34) {
					await hideAndShow();
				} else if (roll < 0.36 && !reduced) {
					await setReduced(true);
					reducedUntil = Date.now() + rng.int(10_000, 40_000);
				} else if (roll < 0.42) {
					if (reduced && rng.chance(0.5)) await setReduced(false);
					await settle("mid-round quiet");
				} else {
					await doStep();
				}
				await gap();
			}
			await settle("round's last change");
			await canonical();
		}

		try {
			await settle("first floor");
			await sample(true);
			while (Date.now() - started < minutes * 60_000) await playRound();
			await drainFrames();
		} finally {
			if (onBoard) note("ended on the board");
			const results = writeResults(true);

			// Steady growth across the round ends, which all show the same floor: no jobs, the default crew, a fresh Studio.
			const steady = samples.filter((item) => item.canonical && item.atS * 1000 >= WARMUP_MS);
			const heap = growth(steady.map((item) => [item.atS, item.heapMB]));
			const nodes = growth(steady.map((item) => [item.atS, item.attached]));
			const listeners = growth(steady.map((item) => [item.atS, item.listeners]));
			const onScreen = (item: Sample) => item.renderers.filter((renderer) => renderer.connected);
			const textures = steady.map((item) => onScreen(item)[0]?.textures ?? -1);
			const glTextures = steady.map((item) => item.gl.textures);
			const leftRenderers = steady.map((item) => item.renderers.filter((renderer) => !renderer.connected).length);
			const summary = {
				seed, minutes, failures: failures.length, counters,
				settle: results.settle, frames: { all: results.frames.all, whileMoving: results.frames.whileMoving },
				heap: { ...heap, first: steady[0]?.heapMB, last: steady.at(-1)?.heapMB, samples: steady.length },
				nodes, listeners, textures, glTextures, leftRenderers,
			};
			console.log(`soak summary ${JSON.stringify(summary, null, 1)}`);
			// Heap: more than 0.25 MB a minute sustained and 4 MB over the run, well above the idle run's noise (see the report).
			if (heap.perMinute > 0.25 && heap.rise > 4) fail("heap growth", `${heap.perMinute.toFixed(2)} MB/min, ${heap.rise.toFixed(1)} MB over the canonical samples`);
			// The same floor has the same elements; nodes kept off the page show in the heap.
			if (nodes.perMinute > 5 && nodes.rise > 100) fail("DOM growth", `${nodes.perMinute.toFixed(0)} elements/min, ${nodes.rise} more on the page over the canonical samples`);
			if (listeners.perMinute > 2 && listeners.rise > 50) fail("event listener growth", `${listeners.perMinute.toFixed(1)}/min, ${listeners.rise} over the canonical samples`);
			if (new Set(textures).size > 1) fail("WebGL textures", `three's texture count differs on the same floor: ${textures.join(", ")}`);
			if (new Set(glTextures).size > 1) fail("WebGL textures (raw)", `live WebGL textures differ on the same floor: ${glTextures.join(", ")}`);
			if (leftRenderers.some((count) => count > 1)) fail("renderers kept", `old renderers still reachable after GC: ${leftRenderers.join(", ")}`);
			writeResults(true);
		}
		expect(failures, JSON.stringify(failures.slice(0, 20), null, 1)).toEqual([]);
	});
});
