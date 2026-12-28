// Fork addition (Plans): end-to-end tests covering the Plans page, all four
// plan kinds, live SSE progression, mid-run changes, crew approval, Show older,
// session Plan tab, board card glance & hover card, Pop out / Dock back, and Esc.

import { expect, test } from "@playwright/test";
import { openDetailsPanel } from "./fork/open-details";
import { openInspector } from "./support/open-inspector";
import { openPlan, setupPlansE2E } from "./support/plans";

test.describe("Plans visualizer", () => {
	test("opens Plans from the menu, views all four sources, live-steps, approves crew, toggles older, pops out, and presses Esc", async ({
		page,
	}) => {
		const harness = await setupPlansE2E(page);
		await page.goto("/");

		// Sidebar Plans row shows AO-only running count (3) and opens the Plans page.
		// Only the shell's menu has that row; without it the page is reached by its address.
		if (process.env.VITE_AO_SHELL === "1") {
			const plansNav = page.getByTestId("shell-menu-plans");
			await expect(plansNav).toBeVisible();
			await expect(page.getByTestId("shell-menu-plans-count")).toContainText("3");
			await plansNav.click();
		} else {
			await page.evaluate(() => {
				window.location.hash = "#/plans";
			});
		}

		await expect(page.getByTestId("plans-page")).toBeVisible();
		const work = page.getByTestId("plan-work-session.ao-demo-1");
		await expect(work.getByTestId("plan-now")).toContainText("Switch the editor colours with the theme");
		await expect(work).toContainText("Write the PR summary");

		// Live SSE step transition: step 4 lands under Done and step 5 becomes the current one.
		await harness.stepPlan("session.ao-demo-1");
		await expect(work.getByTestId("plan-now")).toContainText("Update the snapshot tests");
		await expect(work.locator('.pb-done li[data-fresh="true"]')).toContainText("Switch the editor colours with the theme");

		// Crew job in full: handover label, who is editing, Reviewer note, crew session note.
		await openPlan(page, "crew.export-csv");
		await expect(page.getByTestId("plan-handoff-label")).toContainText("Captain handed over to Builder");
		await expect(page.getByTestId("plan-step-2")).toContainText("Builder is editing");
		await expect(page.getByTestId("plan-step-4")).toContainText("Reviewer is called last");
		await expect(page.getByTestId("plan-detail")).toContainText("From the crew session");

		// Claude Code plan file: stage lanes with next highlight.
		await openPlan(page, "cplan.release-checklist");
		await expect(page.getByTestId("plan-lanes")).toBeVisible();
		await expect(page.getByTestId("plan-lane-item-3")).toHaveAttribute("data-next", "true");

		// Claude Code task list: DAG flowchart with parallel + join annotations.
		await openPlan(page, "ctasks.workspace-build");
		await expect(page.getByTestId("plan-flow")).toBeVisible();
		await expect(page.getByTestId("plan-flow-parallel-label")).toContainText("Runs side by side");
		await expect(page.getByTestId("plan-flow-join-label")).toContainText("#3");

		// Plan changed mid-run: New tag + struck-through dropped step.
		await openPlan(page, "session.docs-site-1");
		await expect(page.getByTestId("plan-state-changed")).toContainText("The agent changed its plan");
		await expect(page.getByTestId("plan-step-3")).toContainText("New");
		await expect(page.getByTestId("plan-step-4")).toHaveAttribute("data-status", "dropped");

		// Approve a waiting crew plan right on the overview, where its steps can be read.
		await page.getByTestId("plans-back").click();
		const waiting = page.getByTestId("plans-group-waiting");
		await expect(waiting).toContainText("Read the Figma frame and post the dark palette");
		await waiting.getByTestId("plans-approve-plan").click();
		await expect(waiting).toHaveCount(0);
		await expect(page.getByTestId("plan-work-crew.job-1").getByTestId("plan-now")).toBeVisible();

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
		const glance = page.getByTestId("plan-card-glance-session.ao-demo-1");
		await expect(glance).toBeVisible();
		await expect(glance).toContainText("Switch the editor colours with the theme");
		await expect(glance).toContainText("3/7");

		await glance.hover();
		await expect(page.getByTestId("plan-card-hover-session.ao-demo-1")).toBeVisible({ timeout: 5_000 });
		await expect(page.getByTestId("plan-card-hover-session.ao-demo-1")).toContainText("Plan · 3 of 7");

		// 2. Session inspector Plan tab.
		await page.goto("/#/projects/ao-demo/sessions/ao-demo-1");
		const inspector = process.env.VITE_AO_SHELL === "1" ? await openDetailsPanel(page) : await openInspector(page);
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
