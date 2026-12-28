// Fork addition (Plans): E2E verification for the Look A run graph, failed check gate, Needs you, Send back, Accept anyway, and reviewer pass.
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { buildStructuredCsvExportPlan } from "../src/renderer/lib/plans/structured-plan-fixtures";
import { openPlan, setupPlansE2E } from "./support/plans";

const CAPTURE_DIR = process.env.AO_PLANS_CAPTURE_DIR ?? "/Volumes/Felix/Work/ao-crew-wip-2026-12-08/plans-specs/captures";

test.describe("Structured plan run graph lifecycle", () => {
	test("approves waiting plan with draft, handles failed gate in Needs you, sends back, accepts, and views finished review", async ({
		page,
	}) => {
		mkdirSync(CAPTURE_DIR, { recursive: true });
		const waiting = buildStructuredCsvExportPlan("waiting", { id: "crew.csv-waiting" });
		const running = buildStructuredCsvExportPlan("running", { id: "crew.csv-running" });
		const failed = buildStructuredCsvExportPlan("failed", { id: "crew.csv-failed" });
		const finished = buildStructuredCsvExportPlan("finished", { id: "crew.csv-finished" });
		const failed2 = buildStructuredCsvExportPlan("failed", { id: "crew.csv-export-failed-2" });

		const harness = await setupPlansE2E(page, {
			projectId: "ao-demo",
			plans: [waiting, running, failed, failed2, finished],
		});

		// 1. Open Plans, sync custom fixtures into browser preview fake, and select waiting plan.
		await page.goto("/#/plans");
		await expect(page.getByTestId("plans-page")).toBeVisible();
		await harness.syncCustomPlans();
		await openPlan(page, waiting.id);
		await expect(page.getByTestId("run-graph-waiting-banner")).toBeVisible();
		await expect(page.getByTestId("run-graph-features-bar")).toBeVisible();
		await expect(page.getByTestId("run-graph-draft-spec-panel")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/run-graph-waiting.png` });

		// Approve the waiting plan and draft spec -> transitions to running.
		await page.getByTestId("run-graph-approve").click();
		await expect(page.getByTestId("run-graph-waiting-banner")).toBeHidden();

		// 2. Select running plan: verify step 4 shows Ran and Checked separately.
		await openPlan(page, running.id);
		await expect(page.getByTestId("run-graph-node-step-4")).toBeVisible();
		await page.getByTestId("run-graph-node-step-4").click();
		await expect(page.getByTestId("run-graph-step-detail")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/run-graph-running.png` });

		// 3. Open Needs you via hash navigation (preserving browser fake) and verify failed gate surfaces there.
		// The page belongs to the shell: without it the address goes Home (fork/needs-you-page.spec.ts).
		if (process.env.VITE_AO_SHELL === "1") {
			await page.evaluate(() => {
				window.location.hash = "#/needs-you";
			});
			await expect(page.getByTestId("needs-you-list")).toBeVisible();
			await expect(page.getByText("Step 4 can't close · Add CSV export").first()).toBeVisible();
			await page.screenshot({ path: `${CAPTURE_DIR}/needs-you-plan-gate.png` });
		}

		// 4. Return to Plans and inspect failed plan: verify gate banner, Send back, and Accept anyway.
		await page.evaluate((id) => {
			window.location.hash = `#/plans?plan=${encodeURIComponent(id)}`;
		}, failed.id);
		await expect(page.getByTestId("run-graph-failed-banner")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/run-graph-failed.png` });

		// Send back step 4 -> banner clears and step goes running.
		await page.getByTestId("run-graph-send-back").click();
		await expect(page.getByTestId("run-graph-failed-banner")).toBeHidden();

		// Open second failed plan to verify Accept anyway.
		await openPlan(page, failed2.id);
		await expect(page.getByTestId("run-graph-failed-banner")).toBeVisible();
		await page.getByTestId("run-graph-accept-anyway").click();
		await expect(page.getByTestId("run-graph-failed-banner")).toBeHidden();

		// 5. Open finished plan: verify finished banner and Read the review panel.
		await openPlan(page, finished.id);
		await expect(page.getByTestId("run-graph-finished-banner")).toBeVisible();
		await page.getByTestId("run-graph-read-review").click();
		await expect(page.getByTestId("run-graph-review-panel")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/run-graph-finished.png` });
	});
});
