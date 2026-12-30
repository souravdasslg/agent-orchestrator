// Fork addition (Crew): 20-minute soak of crew jobs in the sidebar on the
// preview's sample engine at a fast clock. Off unless AO_SOAK=1, untagged.
//
// Run on a production build:
//   AO_E2E_PORT=5212 AO_PERF_PRODUCTION=1 AO_PERF_BUILD_DIR=... \
//   AO_SOAK=1 AO_SOAK_MINUTES=20 AO_SOAK_SEED=1211 \
//   bunx --no-install playwright test --config ... e2e/crew-sidebar-soak.spec.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CDPSession, expect, test } from "@playwright/test";
import { installFakeAgent } from "./support/fake-bridge";

const enabled = process.env.AO_SOAK === "1";
const minutes = Number(process.env.AO_SOAK_MINUTES ?? 20);
const seed = Number(process.env.AO_SOAK_SEED ?? 1211);
const warmupMinutes = Number(process.env.AO_SOAK_WARMUP ?? 4);
const projectId = "notes-app";

const KNOWN_CONSOLE: Array<{ name: string; text: RegExp; url?: RegExp }> = [
	{ name: "notifications stream 502", text: /^Failed to load resource: the server responded with a status of 502/, url: /\/api\/v1\/notifications\/stream/ },
	{ name: "cloud-billing query", text: /cloud-billing/ },
	{ name: "daemon not running", text: /^Failed to load resource: net::ERR_CONNECTION_REFUSED$/, url: /^http:\/\/127\.0\.0\.1:8080\/api\/v1\// },
	{ name: "font preload", text: /was preloaded using link preload but not used/ },
	{ name: "project query undefined", text: /^Query data cannot be undefined\./ },
	{ name: "no queryFn workspaces", text: /No queryFn was passed as an option/ },
	{ name: "setstate in render upstream", text: /Cannot update a component \(`LocalSessionHost`\)/ },
	{ name: "resize observer benign", text: /ResizeObserver loop completed/ },
];

type FakeJob = {
	id: string;
	title: string;
	phase: "planning" | "awaiting_approval" | "running" | "done" | "cancelled";
	archivedAt?: string;
	seats: Array<{ memberId: string; sessionId?: string; standby?: boolean }>;
};

type FakeEngine = {
	listJobs(projectId: string): Promise<FakeJob[]>;
	createJob(projectId: string, text: string, mentions?: readonly string[]): Promise<FakeJob>;
	approvePlan(jobId: string): Promise<FakeJob>;
	renameJob(jobId: string, title: string): Promise<FakeJob>;
	archiveJob(jobId: string, archived?: boolean): Promise<FakeJob>;
	cancelJob(jobId: string): void;
	setScenario(scenario: "empty" | "awaiting" | "running" | "done"): void;
	step(count?: number): void;
};

type HeapSample = {
	atS: number;
	step: number;
	heapMB: number;
	domNodes: number;
	openJobs: number;
	closedJobs: number;
	archivedJobs: number;
};

function mulberry32(start: number) {
	let state = start >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return {
		int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
		pick: <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!,
		chance: (p: number) => next() < p,
	};
}

function linearSlopeMBPerMin(samples: readonly HeapSample[]): number {
	if (samples.length < 3) return 0;
	const xs = samples.map((s) => s.atS / 60);
	const ys = samples.map((s) => s.heapMB);
	const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
	const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
	let num = 0;
	let den = 0;
	for (let i = 0; i < xs.length; i++) {
		const dx = xs[i]! - meanX;
		num += dx * (ys[i]! - meanY);
		den += dx * dx;
	}
	return den > 0 ? num / den : 0;
}

test.describe("crew sidebar soak", () => {
	test.skip(!enabled, "Set AO_SOAK=1 to run the crew sidebar soak");

	test(`soak crew sidebar for ${minutes}m (seed ${seed})`, async ({ page, context }, testInfo) => {
		test.setTimeout(Math.max(minutes * 60_000 + 180_000, 300_000));
		const rng = mulberry32(seed);
		const cdp: CDPSession = await context.newCDPSession(page);
		await cdp.send("Performance.enable");

		const unexpectedErrors: string[] = [];
		const knownCounts: Record<string, number> = {};
		page.on("console", (msg) => {
			if (msg.type() !== "error") return;
			const text = msg.text();
			const url = msg.location().url ?? "";
			const known = KNOWN_CONSOLE.find((k) => k.text.test(text) && (!k.url || k.url.test(url)));
			if (known) {
				knownCounts[known.name] = (knownCounts[known.name] ?? 0) + 1;
				return;
			}
			unexpectedErrors.push(`console.error: ${text} (${url})`);
		});
		page.on("pageerror", (err) => {
			const text = err.message ?? String(err);
			const known = KNOWN_CONSOLE.find((k) => k.text.test(text));
			if (known) {
				knownCounts[known.name] = (knownCounts[known.name] ?? 0) + 1;
				return;
			}
			unexpectedErrors.push(`pageerror: ${text}`);
		});

		await installFakeAgent(page, {
			projectId,
			projectName: projectId,
			expandProject: true,
			workers: [
				{ id: `${projectId}-seat-captain`, title: "Captain", mode: "chat", status: "idle", activity: "idle" },
				{ id: `${projectId}-seat-pm`, title: "PM", mode: "chat", status: "idle", activity: "idle" },
				{ id: `${projectId}-seat-designer`, title: "Designer", mode: "chat", status: "idle", activity: "idle" },
				{ id: `${projectId}-seat-builder`, title: "Builder", mode: "chat", status: "working", activity: "active" },
				{ id: `${projectId}-seat-qa`, title: "QA", mode: "chat", status: "idle", activity: "idle" },
				{ id: `${projectId}-seat-reviewer`, title: "Reviewer", mode: "chat", status: "idle", activity: "idle" },
				{ id: "ordinary-1", title: "Bump dependencies", mode: "chat", status: "idle", activity: "idle" },
				{ id: "ordinary-2", title: "Fix flaky unit test", mode: "chat", status: "idle", activity: "idle" },
			],
		});
		await page.addInitScript((pid) => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ [pid]: true }));
		}, projectId);
		await page.route(`**/api/v1/projects/${projectId}`, (route) =>
			route.fulfill({
				json: {
					project: {
						id: projectId,
						name: projectId,
						path: "/Users/me/code/notes-app",
						kind: "single_repo",
						folderMissing: false,
						defaultBranch: "main",
						config: {},
					},
				},
			}),
		);
		await page.route("**/api/v1/sessions/*/conversation*", (route) =>
			route.fulfill({
				json: {
					sessionId: `${projectId}-seat-builder`,
					conversationId: "conv-soak",
					mode: "chat",
					harness: "claude-code",
					title: "Builder",
					latestSequence: 1,
					controller: { state: "ready" },
					settings: {},
					turns: [],
					items: [],
				},
			}),
		);

		await page.goto(`/#/new?project=${projectId}`);
		await expect(page.locator(`[data-project-row="${projectId}"]`)).toBeVisible({ timeout: 20_000 });

		const prompts = [
			"Dark mode for the editor",
			"Export reports to CSV",
			"Fix Safari flicker on login",
			"Tighten sidebar spacing",
			"Add keyboard navigation to board",
			"Speed up search indexing",
		];
		const taggable = ["designer", "builder", "qa", "reviewer"];

		const startedAt = Date.now();
		const deadline = startedAt + minutes * 60_000;
		const samples: HeapSample[] = [];
		const invariantFailures: string[] = [];
		const actionCounts = { created: 0, approved: 0, stepped: 0, renamed: 0, archived: 0, toggled: 0, opened: 0 };
		let stepNum = 0;
		let lastSampleAt = 0;

		async function sampleHeap() {
			await cdp.send("HeapProfiler.collectGarbage").catch(() => undefined);
			const { metrics } = await cdp.send("Performance.getMetrics");
			const heapBytes = metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
			const domNodes = await page.evaluate(() => document.querySelectorAll("*").length);
			const jobCounts = await page.evaluate(async (pid) => {
				const list = (await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.listJobs(pid)) ?? [];
				let open = 0;
				let closed = 0;
				let archived = 0;
				for (const j of list) {
					if (j.archivedAt) archived++;
					else if (j.phase === "done" || j.phase === "cancelled") closed++;
					else open++;
				}
				return { open, closed, archived };
			}, projectId);
			samples.push({
				atS: Math.round((Date.now() - startedAt) / 1000),
				step: stepNum,
				heapMB: Number((heapBytes / (1024 * 1024)).toFixed(2)),
				domNodes,
				openJobs: jobCounts.open,
				closedJobs: jobCounts.closed,
				archivedJobs: jobCounts.archived,
			});
		}

		async function checkInvariants() {
			const check = await page.evaluate(async (pid) => {
				const fake = (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake;
				const jobs = (await fake?.listJobs(pid)) ?? [];
				const errors: string[] = [];

				const allSeatSessionIds = new Set<string>();
				const archivedIds = new Set<string>();
				const openIds = new Set<string>();
				for (const job of jobs) {
					for (const seat of job.seats) {
						if (seat.sessionId) allSeatSessionIds.add(seat.sessionId);
					}
					if (job.archivedAt) archivedIds.add(job.id);
					else if (job.phase === "planning" || job.phase === "awaiting_approval" || job.phase === "running") {
						openIds.add(job.id);
					}
				}

				const projectContainer = document.querySelector(`[data-project-row="${pid}"]`);
				if (!projectContainer) return ["missing project container"];

				// 1. No seat session appears in the flat session list.
				const flatSessionRows = [...projectContainer.querySelectorAll("[data-session-row]")];
				for (const row of flatSessionRows) {
					const sid = row.getAttribute("data-session-row") ?? "";
					if (allSeatSessionIds.has(sid)) {
						errors.push(`seat session ${sid} leaked into flat session list`);
					}
				}

				// 2. Archived jobs are absent from the sidebar.
				const jobRows = [...projectContainer.querySelectorAll("[data-crew-job-row]")];
				for (const row of jobRows) {
					const jid = row.getAttribute("data-crew-job-row") ?? "";
					if (archivedIds.has(jid)) {
						errors.push(`archived job ${jid} still visible in sidebar`);
					}
				}

				// 3. Each expanded job lists each of its seats at most once (no duplicates).
				for (const row of jobRows) {
					const jid = row.getAttribute("data-crew-job-row") ?? "";
					const members = [...projectContainer.querySelectorAll(`[data-crew-job-members="${jid}"] [data-crew-member-row]`)];
					const seen = new Set<string>();
					for (const m of members) {
						const key = m.getAttribute("data-crew-member-row") ?? "";
						if (seen.has(key)) errors.push(`duplicate member row ${key}`);
						seen.add(key);
					}
				}

				// 4. Open jobs sit above every closed job and every ordinary session row in DOM order.
				const orderedRows = [...projectContainer.querySelectorAll("[data-crew-job-row], [data-session-row]")];
				let seenNonOpen = false;
				for (const el of orderedRows) {
					const jid = el.getAttribute("data-crew-job-row");
					const isOpen = Boolean(jid && openIds.has(jid));
					if (isOpen && seenNonOpen) {
						errors.push(`open job ${jid} rendered below a closed job or ordinary session`);
					}
					if (!isOpen) seenNonOpen = true;
				}
				return errors;
			}, projectId);
			for (const err of check) {
				invariantFailures.push(`step ${stepNum}: ${err}`);
			}
		}

		await sampleHeap();
		lastSampleAt = Date.now();

		while (Date.now() < deadline && invariantFailures.length === 0 && unexpectedErrors.length === 0) {
			stepNum += 1;
			const jobs = await page.evaluate(
				async (pid) => (await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.listJobs(pid)) ?? [],
				projectId,
			);
			const activeJobs = jobs.filter((j) => !j.archivedAt);
			const openJobs = activeJobs.filter((j) => j.phase === "planning" || j.phase === "awaiting_approval" || j.phase === "running");
			const awaitingJobs = activeJobs.filter((j) => j.phase === "awaiting_approval");
			const closedJobs = activeJobs.filter((j) => j.phase === "done" || j.phase === "cancelled");

			// Choose a deterministic seeded action keeping active job count in [1..5].
			if (openJobs.length === 0 || (activeJobs.length < 4 && rng.chance(0.3))) {
				const tagCount = rng.int(0, 2);
				const mentions: string[] = [];
				for (let i = 0; i < tagCount; i++) {
					const pick = rng.pick(taggable);
					if (!mentions.includes(pick)) mentions.push(pick);
				}
				const text = `${rng.pick(prompts)} #${stepNum}`;
				await page.evaluate(
					async ({ pid, text, mentions }) => {
						await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.createJob(pid, text, mentions);
					},
					{ pid: projectId, text, mentions },
				);
				actionCounts.created += 1;
			} else if (awaitingJobs.length > 0 && rng.chance(0.55)) {
				const target = rng.pick(awaitingJobs);
				await page.evaluate(
					async (jid) => {
						await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.approvePlan(jid);
					},
					target.id,
				);
				actionCounts.approved += 1;
			} else if (closedJobs.length > 0 && rng.chance(0.45)) {
				const target = rng.pick(closedJobs);
				if (rng.chance(0.4)) {
					await page.evaluate(
						async ({ jid, title }) => {
							await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.renameJob(jid, title);
						},
						{ jid: target.id, title: `Shipped ${stepNum}` },
					);
					actionCounts.renamed += 1;
				} else {
					await page.evaluate(
						async (jid) => {
							await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.archiveJob(jid, true);
						},
						target.id,
					);
					actionCounts.archived += 1;
				}
			} else if (openJobs.length > 0 && rng.chance(0.15)) {
				const target = rng.pick(openJobs);
				await page.evaluate(
					async ({ jid, title }) => {
						await (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.renameJob(jid, title);
					},
					{ jid: target.id, title: `Updated job ${stepNum}` },
				);
				actionCounts.renamed += 1;
			} else {
				await page.evaluate(() => (window as unknown as { __aoCrewFake?: FakeEngine }).__aoCrewFake?.step(3));
				actionCounts.stepped += 1;
			}

			// Wait for the 1.5s poll / UI settle, then exercise real UI clicks (toggle chevron, open room/member/new).
			await page.waitForTimeout(1_700);
			if (rng.chance(0.4)) {
				const chevrons = page.locator(`[data-project-row="${projectId}"] [data-crew-job-chevron]`);
				const count = await chevrons.count();
				if (count > 0) {
					await chevrons.nth(rng.int(0, count - 1)).click().catch(() => undefined);
					actionCounts.toggled += 1;
				}
			}
			if (rng.chance(0.35)) {
				const openBtns = page.locator(`[data-project-row="${projectId}"] [data-crew-job-open]`);
				const count = await openBtns.count();
				if (count > 0) {
					await openBtns.nth(rng.int(0, count - 1)).click().catch(() => undefined);
					actionCounts.opened += 1;
				}
			} else if (rng.chance(0.25)) {
				const memberBtns = page.locator(`[data-project-row="${projectId}"] [data-crew-member-row] button`);
				const count = await memberBtns.count();
				if (count > 0) {
					await memberBtns.nth(rng.int(0, count - 1)).click().catch(() => undefined);
					actionCounts.opened += 1;
				}
			} else if (rng.chance(0.15)) {
				await page.evaluate((pid) => {
					location.hash = `#/new?project=${pid}`;
				}, projectId);
				actionCounts.opened += 1;
			}

			await page.waitForTimeout(200);
			await checkInvariants();

			if (Date.now() - lastSampleAt >= 30_000) {
				await sampleHeap();
				lastSampleAt = Date.now();
			}
		}

		await sampleHeap();
		const postWarmup = samples.filter((s) => s.atS >= warmupMinutes * 60);
		const slopeMBPerMin = Number(linearSlopeMBPerMin(postWarmup).toFixed(3));
		const firstPost = postWarmup[0]?.heapMB ?? samples[0]?.heapMB ?? 0;
		const lastPost = postWarmup.at(-1)?.heapMB ?? samples.at(-1)?.heapMB ?? 0;
		const netGrowthMB = Number((lastPost - firstPost).toFixed(2));
		const peakHeapMB = Math.max(...samples.map((s) => s.heapMB));

		const report = {
			seed,
			minutes,
			elapsedS: Math.round((Date.now() - startedAt) / 1000),
			steps: stepNum,
			actionCounts,
			samplesCount: samples.length,
			postWarmupSamples: postWarmup.length,
			firstPostWarmupHeapMB: firstPost,
			lastPostWarmupHeapMB: lastPost,
			netGrowthMB,
			peakHeapMB,
			slopeMBPerMin,
			knownConsoleCounts: knownCounts,
			unexpectedErrors,
			invariantFailures,
			samples,
		};
		const outDir = process.env.AO_SOAK_OUT || testInfo.outputDir;
		mkdirSync(outDir, { recursive: true });
		writeFileSync(join(outDir, "crew-sidebar-soak-results.json"), JSON.stringify(report, null, 2));

		expect(unexpectedErrors, `Unexpected console/page errors:\n${unexpectedErrors.join("\n")}`).toEqual([]);
		expect(invariantFailures, `Invariant failures:\n${invariantFailures.join("\n")}`).toEqual([]);
		if (postWarmup.length >= 4) {
			expect(slopeMBPerMin, `Heap slope ${slopeMBPerMin} MB/min exceeded 1.0 MB/min`).toBeLessThan(1.0);
			expect(netGrowthMB, `Post-warmup net heap growth ${netGrowthMB} MB exceeded 25 MB`).toBeLessThan(25);
		}
	});
});
