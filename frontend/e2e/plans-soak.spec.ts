// Fork addition (Plans): long-running browser soak of Plans on a production build.
// Off unless AO_SOAK=1. Runs 20 plans across all four kinds with a fake SSE stream
// pushing a change every 300 ms while switching plans, opening the session Plan tab,
// and toggling Pop out / Dock back.
//
// Pass criteria:
// - no unexpected console or page errors
// - JS heap flat after warm-up
// - frame delta p95 <= 17 ms
// - list never more than 2 s behind the pushed stream

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { PlanDetail } from "../src/renderer/lib/plans/plans-types";
import { openInspector } from "./support/open-inspector";
import { openPlan, setupPlansE2E } from "./support/plans";

const enabled = process.env.AO_SOAK === "1";
const minutes = Number(process.env.AO_SOAK_MINUTES ?? 30);
const seed = Number(process.env.AO_SOAK_SEED ?? 1210);
const warmupMin = Number(process.env.AO_SOAK_WARMUP ?? Math.min(5, Math.max(0.5, minutes / 6)));
const outDir = process.env.AO_SOAK_OUT;

const KNOWN_CONSOLE: RegExp[] = [
	/notifications\/stream/,
	/cloud-billing/,
	/was preloaded using link preload/,
	/net::ERR_CONNECTION_REFUSED/,
	/No queryFn was passed as an option/,
	/Query data cannot be undefined/,
	/Cannot update a component \(`LocalSessionHost`\)/,
	/ResizeObserver loop completed/,
];

function mulberry32(a: number) {
	return () => {
		let t = (a += 0x6d2b79f5);
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function buildTwentyPlans(baseMs: number): PlanDetail[] {
	const plans: PlanDetail[] = [];
	const iso = (offSec: number) => new Date(baseMs + offSec * 1000).toISOString();

	for (let i = 1; i <= 5; i++) {
		const sid = i === 1 ? "ao-demo-1" : `ao-soak-${i}`;
		plans.push({
			id: `session.${sid}`,
			source: "session",
			title: `Session plan ${i}`,
			projectId: "ao-demo",
			projectName: "ao-demo",
			sessionId: sid,
			harness: i % 2 === 0 ? "codex" : "claude-code",
			state: "running",
			current: `Step 2 of session ${i}`,
			done: 1,
			total: 5,
			startedAt: iso(-300),
			updatedAt: iso(-10),
			stepStates: ["completed", "in_progress", "pending", "pending", "pending"],
			steps: [
				{ index: 1, text: `Prepare session ${i}`, status: "completed", startedAt: iso(-300), endedAt: iso(-200), addedAtRevision: 1 },
				{ index: 2, text: `Step 2 of session ${i}`, status: "in_progress", startedAt: iso(-200), endedAt: null, addedAtRevision: 1 },
				{ index: 3, text: `Test session ${i}`, status: "pending", addedAtRevision: 1 },
				{ index: 4, text: `Check types ${i}`, status: "pending", addedAtRevision: 1 },
				{ index: 5, text: `Wrap up ${i}`, status: "pending", addedAtRevision: 1 },
			],
			revision: 1,
			revisions: [{ revision: 1, recordedAt: iso(-300), stepCount: 5, added: 0, dropped: 0 }],
		});
	}

	for (let i = 1; i <= 5; i++) {
		plans.push({
			id: `crew.soak-${i}`,
			source: "crew",
			title: `Crew job ${i}`,
			projectId: "ao-demo",
			projectName: "ao-demo",
			jobId: `soak-${i}`,
			state: "running",
			current: `Build crew step ${i}`,
			done: 1,
			total: 4,
			startedAt: iso(-240),
			updatedAt: iso(-5),
			approvedAt: iso(-240),
			faces: [
				{ id: "captain", name: "Captain", role: "captain", look: "violet.conductor" },
				{ id: "builder", name: "Builder", role: "member", look: "amber.goggles" },
			],
			pen: { id: "builder", name: "Builder", look: "amber.goggles", since: iso(-120) },
			stepStates: ["completed", "in_progress", "pending", "pending"],
			steps: [
				{ index: 1, text: `Scope job ${i}`, status: "completed", owner: { id: "captain", name: "Captain", look: "violet.conductor" }, startedAt: iso(-240), endedAt: iso(-120), addedAtRevision: 1 },
				{ index: 2, text: `Build crew step ${i}`, status: "in_progress", owner: { id: "builder", name: "Builder", look: "amber.goggles" }, penHolder: true, startedAt: iso(-120), endedAt: null, addedAtRevision: 1 },
				{ index: 3, text: `Verify job ${i}`, status: "pending", owner: { id: "qa", name: "QA", look: "teal.loupe" }, addedAtRevision: 1 },
				{ index: 4, text: `Review job ${i}`, status: "pending", owner: { id: "reviewer", name: "Reviewer", look: "green.visor" }, standbyNote: "Reviewer is called at the end", addedAtRevision: 1 },
			],
			revision: 1,
		});
	}

	for (let i = 1; i <= 5; i++) {
		plans.push({
			id: `cplan.soak-${i}`,
			source: "claude_plan",
			title: `Checklist plan ${i}`,
			filePath: `~/.claude/plans/soak-${i}.md`,
			state: "running",
			current: `Next item ${i}`,
			done: 1,
			total: 3,
			updatedAt: iso(-60),
			stepStates: ["completed", "pending", "pending"],
			stages: [
				{
					title: "Stage A",
					subtitle: "prep",
					done: 1,
					total: 2,
					items: [
						{ index: 1, text: `Done item ${i}`, fullText: `Done item ${i}`, checked: true },
						{ index: 2, text: `Next item ${i}`, fullText: `Next item ${i}`, checked: false, next: true },
					],
				},
				{
					title: "Stage B",
					subtitle: "ship",
					done: 0,
					total: 1,
					items: [{ index: 3, text: `Ship item ${i}`, fullText: `Ship item ${i}`, checked: false }],
				},
			],
			revision: 1,
		});
	}

	for (let i = 1; i <= 5; i++) {
		plans.push({
			id: `ctasks.soak-${i}`,
			source: "claude_tasks",
			title: `Task graph ${i} (4 tasks)`,
			projectName: `repo-${i}`,
			state: "running",
			current: `Running task ${i}`,
			done: 1,
			total: 4,
			startedAt: iso(-400),
			updatedAt: iso(-15),
			stepStates: ["completed", "in_progress", "in_progress", "pending"],
			steps: [
				{ index: 1, taskId: "1", text: `Base ${i}`, status: "completed", startedAt: iso(-400), endedAt: iso(-250), addedAtRevision: 1 },
				{ index: 2, taskId: "2", text: `Left ${i}`, activeForm: `Running task ${i}`, status: "in_progress", startedAt: iso(-250), endedAt: null, addedAtRevision: 1 },
				{ index: 3, taskId: "3", text: `Right ${i}`, activeForm: `Checking task ${i}`, status: "in_progress", startedAt: iso(-200), endedAt: null, addedAtRevision: 1 },
				{ index: 4, taskId: "4", text: `Join ${i}`, status: "pending", addedAtRevision: 1 },
			],
			edges: [
				{ fromId: "1", toId: "2" },
				{ fromId: "1", toId: "3" },
				{ fromId: "2", toId: "4" },
				{ fromId: "3", toId: "4" },
			],
			revision: 1,
		});
	}

	return plans;
}

test.describe("Plans soak", () => {
	test.skip(!enabled, "Set AO_SOAK=1 to run the Plans soak test");

	test(`soaks 20 plans for ${minutes}m with 300ms stream pushes`, async ({ page }, testInfo) => {
		test.setTimeout(Math.max(120_000, Math.round(minutes * 60_000) + 180_000));

		const rand = mulberry32(seed);
		const plans = buildTwentyPlans(Date.now());
		const harness = await setupPlansE2E(page, { plans });

		const consoleErrors: string[] = [];
		const pageErrors: string[] = [];
		page.on("console", (msg) => {
			if (msg.type() !== "error") return;
			const text = msg.text();
			if (KNOWN_CONSOLE.some((re) => re.test(text))) return;
			consoleErrors.push(text);
		});
		page.on("pageerror", (err) => pageErrors.push(String(err)));

		const cdp = await page.context().newCDPSession(page);

		await page.goto("/#/plans");
		await expect(page.getByTestId("plans-page")).toBeVisible();
		await harness.syncCustomPlans();
		await expect(page.getByTestId("plan-row-session.ao-demo-1")).toContainText("Session plan 1");

		// Install rAF frame-time collector inside the page.
		await page.evaluate(() => {
			const w = window as unknown as { __aoFrameDeltas?: number[]; __aoFrameStop?: () => void };
			w.__aoFrameDeltas = [];
			let last = performance.now();
			let active = true;
			const tick = (now: number) => {
				if (!active) return;
				const dt = now - last;
				last = now;
				if (dt > 0 && dt < 200) w.__aoFrameDeltas!.push(dt);
				if (w.__aoFrameDeltas!.length > 50_000) w.__aoFrameDeltas!.splice(0, 10_000);
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
			w.__aoFrameStop = () => {
				active = false;
			};
		});

		const startMs = Date.now();
		const endMs = startMs + minutes * 60_000;
		const warmupEndMs = startMs + warmupMin * 60_000;

		const heapSamples: Array<{ atS: number; mb: number }> = [];
		const lagSamplesMs: number[] = [];
		let pushes = 0;
		let switches = 0;

		while (Date.now() < endMs) {
			const cycleStart = Date.now();

			// Pick one of the 20 plans and mutate it, then emit plans_changed.
			const idx = Math.floor(rand() * plans.length);
			const plan = plans[idx];
			plan.revision += 1;
			plan.updatedAt = new Date().toISOString();
			if (plan.steps && plan.steps.length > 0) {
				const active = plan.steps.findIndex((s) => s.status === "in_progress");
				if (active >= 0) {
					plan.steps[active].status = "completed";
					plan.steps[active].endedAt = plan.updatedAt;
					const next = (active + 1) % plan.steps.length;
					if (next === 0) {
						for (const s of plan.steps) {
							s.status = "pending";
							s.startedAt = null;
							s.endedAt = null;
						}
					}
					plan.steps[next].status = "in_progress";
					plan.steps[next].startedAt = plan.updatedAt;
					plan.steps[next].endedAt = null;
					plan.current = plan.steps[next].text;
					plan.done = plan.steps.filter((s) => s.status === "completed").length;
					plan.stepStates = plan.steps.map((s) => s.status);
				}
			}
			harness.setDetail(plan);
			await harness.pushChange(plan.id);
			pushes++;

			// Every 10 pushes (~3s): switch selected plan, check lag, sample heap, or toggle views.
			if (pushes % 10 === 0) {
				const target = plans[Math.floor(rand() * plans.length)];
				const back = page.getByTestId("plans-back");
				if (await back.isVisible().catch(() => false)) await back.click();
				else if (await page.getByTestId(`plan-row-${target.id}`).isVisible().catch(() => false)) await openPlan(page, target.id);
				switches++;
			}

			if (pushes % 25 === 0) {
				// Measure list freshness lag against a targeted change on plans[0].
				const probe = plans[0];
				const marker = `Probe rev ${probe.revision + 1}`;
				probe.revision += 1;
				probe.title = marker;
				probe.updatedAt = new Date().toISOString();
				harness.setDetail(probe);
				const tPush = Date.now();
				await harness.pushChange(probe.id);
				const back = page.getByTestId("plans-back");
				if (await back.isVisible().catch(() => false)) await back.click();
				const row = page.getByTestId(`plan-row-${probe.id}`);
				await expect(row).toBeVisible({ timeout: 2_000 });
				await expect(row).toContainText(marker, { timeout: 2_000 });
				lagSamplesMs.push(Date.now() - tPush);
			}

			if (pushes % 60 === 0) {
				// Toggle Pop out -> Dock back and briefly visit session Plan tab, then return to /plans.
				const popBtn = page.getByTestId("plans-pop-out");
				if (await popBtn.isVisible().catch(() => false)) {
					await popBtn.click();
					const dockBtn = page.getByTestId("plans-dock-back");
					if (await dockBtn.isVisible().catch(() => false)) {
						await dockBtn.click();
					}
				}
				await page.goto("/#/projects/ao-demo/sessions/ao-demo-1");
				const toggleBtn = page.getByRole("button", { name: "Open inspector panel" });
				if (await toggleBtn.isVisible().catch(() => false)) {
					const inspector = await openInspector(page);
					const tab = inspector.getByRole("tab", { name: /^Plan$/ });
					if (await tab.isVisible().catch(() => false)) {
						await tab.click();
					}
				}
				await page.goto("/#/plans");
				await expect(page.getByTestId("plans-page")).toBeVisible();

				// Sample JS heap via CDP after GC.
				await cdp.send("HeapProfiler.collectGarbage").catch(() => undefined);
				const { usedSize } = await cdp.send("Runtime.getHeapUsage");
				const atS = Math.round((Date.now() - startMs) / 1000);
				if (Date.now() >= warmupEndMs) {
					heapSamples.push({ atS, mb: Number((usedSize / (1024 * 1024)).toFixed(2)) });
				}
			}

			const elapsed = Date.now() - cycleStart;
			const wait = Math.max(10, 300 - elapsed);
			await page.waitForTimeout(wait);
		}

		// Collect frame p95.
		const deltas = await page.evaluate(() => {
			const w = window as unknown as { __aoFrameDeltas?: number[]; __aoFrameStop?: () => void };
			w.__aoFrameStop?.();
			return [...(w.__aoFrameDeltas ?? [])];
		});
		deltas.sort((a, b) => a - b);
		const p95 = deltas.length > 0 ? deltas[Math.floor(deltas.length * 0.95)] : 0;
		const maxLagMs = lagSamplesMs.length > 0 ? Math.max(...lagSamplesMs) : 0;

		const firstHeap = heapSamples[0]?.mb ?? 0;
		const lastHeap = heapSamples[heapSamples.length - 1]?.mb ?? 0;
		const heapDeltaMB = Number((lastHeap - firstHeap).toFixed(2));

		const report = {
			seed,
			minutes,
			pushes,
			switches,
			consoleErrors,
			pageErrors,
			frameSamples: deltas.length,
			frameP95Ms: Number(p95.toFixed(2)),
			maxLagMs,
			heapSamples,
			heapDeltaMB,
		};

		const dir = outDir ?? testInfo.outputDir;
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "plans-soak-results.json"), JSON.stringify(report, null, 2));

		expect(consoleErrors, `unexpected console errors: ${consoleErrors.join("; ")}`).toEqual([]);
		expect(pageErrors, `unexpected page errors: ${pageErrors.join("; ")}`).toEqual([]);
		expect(p95, `frame p95 ${p95.toFixed(2)}ms exceeded 17ms`).toBeLessThanOrEqual(17);
		if (pushes >= 25) {
			expect(lagSamplesMs.length, "expected at least one freshness lag sample").toBeGreaterThan(0);
		}
		expect(maxLagMs, `max stream lag ${maxLagMs}ms exceeded 2000ms`).toBeLessThanOrEqual(2000);
		if (heapSamples.length >= 3) {
			expect(heapDeltaMB, `heap grew by ${heapDeltaMB}MB after warm-up`).toBeLessThanOrEqual(25);
		}
	});
});
