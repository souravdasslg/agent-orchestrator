// Fork addition (Plans). Tests all four plan states: No plan yet, Waiting for
// your yes (crew approve + session open), Finished, and Changed mid-run (New + dropped).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n/instance";
import { CrewClientContext, type CrewClient } from "../../lib/crew/crew-client";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import { PlansFake } from "../../lib/plans/plans-fake";
import { PlansPage } from "./PlansPage";
import { PlanEmptyState, PlanWaitingBanner } from "./PlanStates";

function renderWithFake(initialPlanId?: string, scenario: "default" | "states" = "default") {
	const fake = new PlansFake();
	if (scenario !== "default") fake.setScenario(scenario);
	const client: PlansClient = {
		list: (opts) => fake.list(opts),
		get: (id) => fake.get(id),
		subscribe: (fn) => fake.subscribe(fn),
	};
	const approvePlan = vi.fn(async (jobId: string) => {
		await fake.approveCrewPlan(jobId);
	});
	const crewClient = {
		jobs: { approvePlan },
	} as unknown as CrewClient;
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const onOpenSession = vi.fn();
	const onOpenRoom = vi.fn();
	render(
		<I18nextProvider i18n={appI18n}>
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={crewClient}>
					<PlansClientContext.Provider value={client}>
						<PlansPage initialPlanId={initialPlanId} onOpenSession={onOpenSession} onOpenRoom={onOpenRoom} />
					</PlansClientContext.Provider>
				</CrewClientContext.Provider>
			</QueryClientProvider>
		</I18nextProvider>,
	);
	return { fake, approvePlan, onOpenSession, onOpenRoom };
}

describe("PlanStates", () => {
	it("shows waiting banner and approves a crew plan inline", async () => {
		renderWithFake("crew.dark-mode-editor");

		await waitFor(() => {
			expect(screen.getByTestId("plan-state-waiting")).toBeInTheDocument();
		});
		expect(screen.getByTestId("plans-approve-plan")).toBeInTheDocument();

		fireEvent.click(screen.getByTestId("plans-approve-plan"));
		await waitFor(() => {
			expect(screen.queryByTestId("plan-state-waiting")).not.toBeInTheDocument();
			expect(screen.getByTestId("plan-step-1")).toHaveAttribute("data-status", "in_progress");
		});
	});

	it("shows finished banner for completed plans", async () => {
		renderWithFake("session.bump-react");
		await waitFor(() => {
			expect(screen.getByTestId("plan-state-finished")).toHaveTextContent("All 6 steps done");
		});
	});

	it("shows changed mid-run banner with New tag and struck-through dropped step", async () => {
		renderWithFake("session.rewrite-api-ref");
		await waitFor(() => {
			expect(screen.getByTestId("plan-state-changed")).toHaveTextContent("The agent changed its plan");
		});
		expect(screen.getByTestId("plan-state-changed")).toHaveTextContent("+1");
		expect(screen.getByTestId("plan-state-changed")).toHaveTextContent("−1");
		expect(screen.getByTestId("plan-step-3")).toHaveTextContent("New");
		expect(screen.getByTestId("plan-step-4")).toHaveAttribute("data-status", "dropped");
	});

	it("shows No plan yet empty state and opens the session", () => {
		const onOpenSession = vi.fn();
		render(
			<I18nextProvider i18n={appI18n}>
				<PlanEmptyState
					plan={{
						id: "session.idle",
						source: "session",
						title: "Bump React",
						projectId: "ao-demo",
						sessionId: "ao-demo-idle",
						harness: "codex",
						state: "idle",
						done: 0,
						total: 0,
						revision: 0,
					}}
					onOpenSession={onOpenSession}
				/>
			</I18nextProvider>,
		);
		expect(screen.getByTestId("plan-state-empty")).toHaveTextContent("No plan yet");
		expect(screen.getByTestId("plan-state-empty")).toHaveTextContent("Codex");
		fireEvent.click(screen.getByTestId("plan-empty-open-session"));
		expect(onOpenSession).toHaveBeenCalledWith("ao-demo", "ao-demo-idle");
	});

	it("shows proposal text and Open the session for a waiting plain session plan (never inline approve)", () => {
		const onOpenSession = vi.fn();
		render(
			<I18nextProvider i18n={appI18n}>
				<PlanWaitingBanner
					plan={{
						id: "session.wait-1",
						source: "session",
						title: "Refactor auth",
						projectId: "ao-demo",
						sessionId: "s-1",
						state: "waiting",
						done: 0,
						total: 0,
						proposalText: "1. Split middleware\n2. Add tests",
						revision: 0,
					}}
					onOpenSession={onOpenSession}
				/>
			</I18nextProvider>,
		);
		expect(screen.queryByTestId("plans-approve-plan")).not.toBeInTheDocument();
		expect(screen.getByTestId("plan-proposal-text")).toHaveTextContent("Split middleware");
		fireEvent.click(screen.getByTestId("plans-waiting-open-session"));
		expect(onOpenSession).toHaveBeenCalledTimes(1);
	});
});
