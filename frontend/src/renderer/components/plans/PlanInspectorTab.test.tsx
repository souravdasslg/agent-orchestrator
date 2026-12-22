// Fork addition (Plans). Tests PlanInspectorTab summary, compact strip, compact chain,
// and Open in Plans callback.

import { fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n/instance";
import { PlansFake } from "../../lib/plans/plans-fake";
import { buildStructuredCsvExportPlan } from "../../lib/plans/structured-plan-fixtures";
import { PlanInspectorTab } from "./PlanInspectorTab";

describe("PlanInspectorTab", () => {
	it("renders compact strip, chain without numbers, revision header, and Open in Plans link", async () => {
		const fake = new PlansFake();
		const plan = await fake.get("session.ao-demo-1");
		const onOpenInPlans = vi.fn();

		render(
			<I18nextProvider i18n={appI18n}>
				<PlanInspectorTab plan={plan} onOpenInPlans={onOpenInPlans} />
			</I18nextProvider>,
		);

		expect(screen.getByTestId("plan-inspector-summary")).toHaveTextContent("3 of 7 done");
		expect(screen.getByTestId("plan-inspector-summary")).toHaveTextContent("Revision 3");
		expect(screen.getByTestId("plan-chain")).toHaveAttribute("data-compact", "true");
		expect(screen.getByTestId("plan-step-4")).toHaveAttribute("data-status", "in_progress");

		fireEvent.click(screen.getByTestId("plan-inspector-open-plans"));
		expect(onOpenInPlans).toHaveBeenCalledWith("session.ao-demo-1");
	});

	it("stops spinners in the chain and the run graph while the job is paused", async () => {
		const chain = await new PlansFake().get("session.ao-demo-1");
		const graph = buildStructuredCsvExportPlan("running");
		const moving = '.session-spinner, .rg-edge[data-state="live"]';

		for (const plan of [chain, graph]) {
			const view = (pausedAt?: string) => (
				<I18nextProvider i18n={appI18n}>
					<PlanInspectorTab plan={plan} pausedAt={pausedAt} />
				</I18nextProvider>
			);
			const { container, rerender, unmount } = render(view());
			expect(container.querySelector(moving)).not.toBeNull();
			rerender(view("2026-12-08T10:00:00Z"));
			expect(container.querySelector(moving)).toBeNull();
			unmount();
		}
	});

	it("stops the clock and the spinners of a finished plan whose step was left open", async () => {
		const plan = await new PlansFake().get("session.ao-demo-1");
		const { container } = render(
			<I18nextProvider i18n={appI18n}>
				<PlanInspectorTab plan={{ ...plan, state: "finished", updatedAt: new Date().toISOString() }} />
			</I18nextProvider>,
		);
		expect(screen.getByTestId("plan-step-4")).toHaveAttribute("data-status", "in_progress");
		expect(container.querySelector(".session-spinner")).toBeNull();
	});
});
