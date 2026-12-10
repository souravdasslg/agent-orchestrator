// Fork addition (Plans). Tests PlanInspectorTab summary, compact strip, compact chain,
// and Open in Plans callback.

import { fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n/instance";
import { PlansFake } from "../../lib/plans/plans-fake";
import { PlanInspectorTab } from "./PlanInspectorTab";

describe("PlanInspectorTab", () => {
	it("renders compact strip, chain without numbers, revision header, and Open in Plans link", async () => {
		const fake = new PlansFake();
		const plan = await fake.get("session.dark-mode-toggle");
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
		expect(onOpenInPlans).toHaveBeenCalledWith("session.dark-mode-toggle");
	});
});
