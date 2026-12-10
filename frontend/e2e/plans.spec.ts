// Fork addition (Plans): end-to-end tests covering the Plans page, all four
// plan kinds, live SSE progression, mid-run changes, crew approval, Show older,
// session Plan tab, board card glance & hover card, Pop out / Dock back, and Esc.

import { expect, test } from "@playwright/test";
import { openInspector } from "./support/open-inspector";
import { setupPlansE2E } from "./support/plans";

test.describe("Plans visualizer", () => {
	test("opens Plans from the menu, views all four sources, live-steps, approves crew, toggles older, pops out, and presses Esc", async ({
		page,
	}) => {
		const harness = await setupPlansE2E(page);
		await page.goto("/");

		// Sidebar Plans row shows running count and opens the Plans page.
		const plansNav = page.getByTestId("shell-menu-plans");
		await expect(plansNav).toBeVisible();
		await expect(page.getByTestId("shell-menu-plans-count")).toContainText("5");
		await plansNav.click();

		await expect(page.getByTestId("plans-page")).toBeVisible();
		await expect(page.getByTestId("plan-row-session.dark-mode-toggle")).toBeVisible();
		await expect(page.getByTestId("plan-step-4")).toHaveAttribute("data-status", "in_progress");

		// Live SSE step transition: step 4 moves to completed and step 5 lights up.
		await harness.stepPlan("session.dark-mode-toggle");
		await expect(page.getByTestId("plan-step-4")).toHaveAttribute("data-status", "completed");
		await expect(page.getByTestId("plan-step-5")).toHaveAttribute("data-status", "in_progress");

		// Pick crew job plan: handoff label, pen holder, Reviewer note, room note.
		await page.getByTestId("plan-row-crew.export-csv").click();
		await expect(page.getByTestId("plan-handoff-label")).toContainText("Captain handed the pen to Builder");
		await expect(page.getByTestId("plan-step-2")).toContainText("Builder holds the pen");
		await expect(page.getByTestId("plan-step-4")).toContainText("Reviewer is called at the end");
		await expect(page.getByTestId("plan-detail")).toContainText("From the room");

		// Pick Claude Code plan file: stage lanes with next highlight.
		await page.getByTestId("plan-row-cplan.release-checklist").click();
		await expect(page.getByTestId("plan-lanes")).toBeVisible();
		await expect(page.getByTestId("plan-lane-item-3")).toHaveAttribute("data-next", "true");

		// Pick Claude Code task list: DAG flowchart with parallel + join annotations.
		await page.getByTestId("plan-row-ctasks.workspace-build").click();
		await expect(page.getByTestId("plan-flow")).toBeVisible();
		await expect(page.getByTestId("plan-flow-parallel-label")).toContainText("Runs side by side");
		await expect(page.getByTestId("plan-flow-join-label")).toContainText("#3");

		// Pick plan changed mid-run: New tag + struck-through dropped step.
		await page.getByTestId("plan-row-session.rewrite-api-ref").click();
		await expect(page.getByTestId("plan-state-changed")).toContainText("The agent changed its plan");
		await expect(page.getByTestId("plan-step-3")).toContainText("New");
		await expect(page.getByTestId("plan-step-4")).toHaveAttribute("data-status", "dropped");

		// Pick waiting crew plan and click Approve plan inline.
		await page.getByTestId("plan-row-crew.dark-mode-editor").click();
		await expect(page.getByTestId("plan-state-waiting")).toBeVisible();
		await page.getByTestId("plans-approve-plan").click();
		await expect(page.getByTestId("plan-state-waiting")).toHaveCount(0);
		await expect(page.getByTestId("plan-step-1")).toHaveAttribute("data-status", "in_progress");

		// Show older reveals >24h Claude Code plan.
		await expect(page.getByTestId("plan-row-cplan.older-migration")).toHaveCount(0);
		await page.getByTestId("plans-show-older").click();
		await expect(page.getByTestId("plan-row-cplan.older-migration")).toBeVisible();

		// Pop out and Dock back through the fake window.aoPlans bridge.
		await page.getByTestId("plans-pop-out").click();
		await expect(page.getByTestId("plans-dock-back")).toBeVisible();
		await expect(page.getByTestId("plans-keep-on-top")).toBeVisible();
		await page.getByTestId("plans-keep-on-top").click();
		const popped = await harness.bridgeState();
		expect(popped.open).toBe(true);
		expect(popped.keepOnTop).toBe(true);

		await page.getByTestId("plans-dock-back").click();
		await expect(page.getByTestId("plans-pop-out")).toBeVisible();
		const docked = await harness.bridgeState();
		expect(docked.open).toBe(false);

		// Esc returns from Plans cleanly.
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("plans-page")).toHaveCount(0);
	});

	test("shows the Plan tab inside a session inspector and the board card glance + hover chain", async ({ page }) => {
		await setupPlansE2E(page);

		// 1. Board card glance & hover card.
		await page.goto("/#/projects/ao-demo");
		const glance = page.getByTestId("plan-card-glance-session.dark-mode-toggle");
		await expect(glance).toBeVisible();
		await expect(glance).toContainText("Switch the editor colours with the theme");
		await expect(glance).toContainText("3/7");

		await glance.hover();
		await expect(page.getByTestId("plan-card-hover-session.dark-mode-toggle")).toBeVisible({ timeout: 5_000 });
		await expect(page.getByTestId("plan-card-hover-session.dark-mode-toggle")).toContainText("Plan · 3 of 7");

		// 2. Session inspector Plan tab.
		await page.goto("/#/projects/ao-demo/sessions/ao-demo-1");
		const inspector = await openInspector(page);
		const planTabTrigger = inspector.getByRole("tab", { name: /^Plan$/ });
		await expect(planTabTrigger).toBeVisible();
		await planTabTrigger.click();

		await expect(page.getByTestId("plan-inspector-tab")).toBeVisible();
		await expect(page.getByTestId("plan-inspector-summary")).toContainText("3 of 7 done");
		await expect(page.getByTestId("plan-inspector-open-plans")).toBeVisible();

		await page.getByTestId("plan-inspector-open-plans").click();
		await expect(page.getByTestId("plans-page")).toBeVisible();
	});
});
