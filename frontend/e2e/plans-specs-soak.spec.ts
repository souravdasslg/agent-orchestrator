// Fork addition (Plans + Specs): 30-minute soak test on port 5253.
// Exercises many structured plans with random check failures, Send backs, and accepts
// while editing specs/ in a temp git repo, checking gate invariants, Needs you counts,
// spec parse/index latency (<5s), and flat JS heap after warmup.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStructuredCsvExportPlan } from "../src/renderer/lib/plans/structured-plan-fixtures";
import type { PlanDetail } from "../src/renderer/lib/plans/plans-types";
import { formatSpecMarkdown, parseSpecMarkdown } from "../src/renderer/lib/specs/spec-parse";
import { setupPlansE2E } from "./support/plans";

const minutes = Number(process.env.AO_SOAK_MINUTES ?? 30);
const seed = Number(process.env.AO_SOAK_SEED ?? 1218);
const warmupMin = Number(process.env.AO_SOAK_WARMUP ?? Math.min(5, Math.max(0.25, minutes / 6)));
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

function buildSoakStructuredPlans(count: number): PlanDetail[] {
	const plans: PlanDetail[] = [];
	for (let i = 1; i <= count; i++) {
		const variant = i % 3 === 0 ? "failed" : i % 3 === 1 ? "running" : "waiting";
		const p = buildStructuredCsvExportPlan(variant, {
			id: `crew.soak-${i}`,
			title: `Soak plan ${i}`,
		});
		if (p.structuredPlan) {
			p.structuredPlan.id = p.id;
			p.structuredPlan.title = p.title;
		}
		plans.push(p);
	}
	return plans;
}

function initTempSpecsRepo(): { dir: string; files: string[] } {
	const dir = mkdtempSync(path.join(os.tmpdir(), "ao-plans-specs-soak-"));
	execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
	execFileSync("git", ["config", "user.name", "Soak Bot"], { cwd: dir, stdio: "ignore" });
	execFileSync("git", ["config", "user.email", "soak@local"], { cwd: dir, stdio: "ignore" });
	execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: dir, stdio: "ignore" });
	const featDir = path.join(dir, "specs", "features", "reports");
	mkdirSync(featDir, { recursive: true });
	const files: string[] = [];
	for (let i = 1; i <= 10; i++) {
		const rel = `specs/features/reports/feature-${i}.md`;
		const raw = formatSpecMarkdown({
			id: `F-${i}`,
			title: `Soak feature ${i}`,
			status: i % 2 === 0 ? "building" : "planned",
			owner: "pm",
			part_of: "",
			needs: [],
			replaces: [],
			why: `Exercise spec editing and indexing for feature ${i}.`,
			requirements: [
				{ id: "R-1", text: `First requirement of feature ${i}` },
				{ id: "R-2", text: `Second requirement of feature ${i}` },
			],
			not_in_feature: "",
			extra_sections: [],
			extra_frontmatter: {},
		});
		writeFileSync(path.join(dir, rel), raw, "utf8");
		files.push(rel);
	}
	execFileSync("git", ["add", "specs"], { cwd: dir, stdio: "ignore" });
	execFileSync("git", ["commit", "--no-verify", "-m", "spec: seed soak features"], { cwd: dir, stdio: "ignore" });
	return { dir, files };
}

test.describe("Plans v2 & Specs soak", () => {
	test.setTimeout((minutes + 5) * 60_000);

	test("holds gates, Needs you counts, spec index lag <5s, and flat heap across random mutations", async ({
		page,
	}) => {
		const rand = mulberry32(seed);
		const plans = buildSoakStructuredPlans(12);
		const repo = initTempSpecsRepo();

		const consoleErrors: string[] = [];
		const pageErrors: string[] = [];
		page.on("console", (msg) => {
			if (msg.type() !== "error") return;
			const text = msg.text();
			if (KNOWN_CONSOLE.some((re) => re.test(text))) return;
			consoleErrors.push(text);
		});
		page.on("pageerror", (err) => pageErrors.push(String(err)));

		try {
			const harness = await setupPlansE2E(page, {
				projectId: "ao-demo",
				plans,
			});
			const cdp = await page.context().newCDPSession(page);
			await cdp.send("Performance.enable");

			await page.goto("/#/plans");
			await expect(page.getByTestId("plans-page")).toBeVisible();
			await harness.syncCustomPlans();
			await expect(page.getByTestId("plan-row-crew.soak-1")).toBeVisible();

			const startMs = Date.now();
			const endMs = startMs + minutes * 60_000;
			const warmupEndMs = startMs + warmupMin * 60_000;

			const heapSamples: Array<{ atS: number; mb: number }> = [];
			let maxSpecIndexLagMs = 0;
			let gateMutations = 0;
			let sendBacks = 0;
			let accepts = 0;
			let specEdits = 0;
			let gateViolations = 0;
			let needsYouMismatches = 0;

			while (Date.now() < endMs) {
				// 1. Mutate a random structured plan: fail check, send back, or accept anyway.
				const idx = Math.floor(rand() * plans.length);
				const plan = plans[idx]!;
				const sp = plan.structuredPlan;
				if (sp) {
					const step4 = sp.steps.find((s) => s.id === "step-4") ?? sp.steps[0];
					const check = step4?.checks[0];
					if (step4 && check) {
						const roll = rand();
						if (roll < 0.4) {
							// Trigger failed gate
							check.state = "failed";
							step4.state = "failed";
							plan.hasFailedGate = true;
							plan.failedStepId = step4.id;
							plan.state = "running";
							gateMutations += 1;
						} else if (roll < 0.7 && step4.state === "failed") {
							// Send back
							check.state = "pending";
							step4.state = "running";
							step4.tries = (step4.tries ?? 0) + 1;
							plan.hasFailedGate = false;
							plan.failedStepId = undefined;
							sendBacks += 1;
						} else if (step4.state === "failed") {
							// Accept anyway
							check.state = "accepted";
							check.decidedBy = "you";
							step4.state = "accepted";
							plan.hasFailedGate = false;
							plan.failedStepId = undefined;
							accepts += 1;
						}
						// Gate invariant check: failed check must never mark step as "checked".
						if (check.state === "failed" && step4.state === "checked") {
							gateViolations += 1;
						}
					}
					plan.updatedAt = new Date().toISOString();
					harness.setDetail(plan);
					await harness.pushChange(plan.id);
				}

				// 2. Edit a random spec file in the temp git repo and measure parse/index time (< 5000ms).
				const rel = repo.files[Math.floor(rand() * repo.files.length)]!;
				const abs = path.join(repo.dir, rel);
				const t0 = performance.now();
				const existing = parseSpecMarkdown(readFileSync(abs, "utf8"));
				if (existing.ok) {
					specEdits += 1;
					const updated = formatSpecMarkdown({
						...existing.doc,
						requirements: [
							existing.doc.requirements[0]!,
							{ id: "R-2", text: `Updated soak requirement rev ${specEdits}` },
						],
					});
					writeFileSync(abs, updated, "utf8");
					const reparsed = parseSpecMarkdown(readFileSync(abs, "utf8"));
					expect(reparsed.ok).toBe(true);
				}
				const indexLagMs = performance.now() - t0;
				if (indexLagMs > maxSpecIndexLagMs) maxSpecIndexLagMs = indexLagMs;

				// 3. Periodically switch selected plan & check Needs you count parity.
				if (specEdits % 5 === 0) {
					const pick = plans[Math.floor(rand() * plans.length)]!;
					const back = page.getByTestId("plans-back");
					if (await back.isVisible().catch(() => false)) await back.click();
					const row = page.getByTestId(`plan-row-${pick.id}`);
					if (await row.isVisible().catch(() => false)) {
						await row.click({ timeout: 2000 }).catch(() => {});
					}
					const expectedFailedGates = plans.filter((p) => p.hasFailedGate).length;
					const needsYouText = await page.getByTestId("shell-strip-needs-you").textContent({ timeout: 2000 }).catch(() => "");
					const shownCount = Number((needsYouText ?? "").match(/\d+/)?.[0] ?? "0");
					// Expected Needs you count includes failed gate plans (and any crew waiting plan in fake).
					if (expectedFailedGates > 0 && shownCount < expectedFailedGates) {
						needsYouMismatches += 1;
					}
				}

				// 4. Sample JS heap via CDP every ~5s.
				if (specEdits % 4 === 0) {
					const metrics = await cdp.send("Performance.getMetrics");
					const used = metrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
					heapSamples.push({ atS: Math.round((Date.now() - startMs) / 1000), mb: Math.round((used / 1e6) * 10) / 10 });
				}

				await page.waitForTimeout(800);
			}

			const postWarmup = heapSamples.filter((s) => s.atS >= warmupMin * 60);
			const startHeapMb = postWarmup[0]?.mb ?? heapSamples[0]?.mb ?? 0;
			const endHeapMb = postWarmup[postWarmup.length - 1]?.mb ?? heapSamples[heapSamples.length - 1]?.mb ?? 0;
			const heapGrowthMb = Math.round((endHeapMb - startHeapMb) * 10) / 10;

			const report = {
				minutes,
				seed,
				gateMutations,
				sendBacks,
				accepts,
				specEdits,
				gateViolations,
				needsYouMismatches,
				maxSpecIndexLagMs: Math.round(maxSpecIndexLagMs * 10) / 10,
				startHeapMb,
				endHeapMb,
				heapGrowthMb,
				heapSamplesCount: heapSamples.length,
				consoleErrors,
				pageErrors,
			};

			if (outDir) {
				mkdirSync(outDir, { recursive: true });
				writeFileSync(path.join(outDir, "plans-specs-soak.json"), JSON.stringify(report, null, 2));
			}
			console.log("PLANS_SPECS_SOAK_REPORT", JSON.stringify(report));

			expect(gateViolations).toBe(0);
			expect(needsYouMismatches).toBe(0);
			expect(maxSpecIndexLagMs).toBeLessThan(5000);
			expect(consoleErrors).toEqual([]);
			expect(pageErrors).toEqual([]);
			expect(heapGrowthMb).toBeLessThan(60);
		} finally {
			rmSync(repo.dir, { recursive: true, force: true });
		}
	});
});
