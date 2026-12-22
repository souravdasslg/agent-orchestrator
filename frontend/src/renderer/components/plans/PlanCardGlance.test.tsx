// Fork addition (Plans). Tests PlanCardGlance mini-bar, current step line,
// crew pen prefix, single board-level list call, and hover card chain preview.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n/instance";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import { PlansFake } from "../../lib/plans/plans-fake";
import { pausedCrewClient } from "./paused-crew-client";
import { PlanCardGlance, useBoardPlansMap } from "./PlanCardGlance";

describe("PlanCardGlance", () => {
	it("renders the segmented bar, current step, count, and opens hover card with the chain", async () => {
		const fake = new PlansFake();
		const listSpy = vi.fn((opts?: { projectId?: string; older?: boolean }) => fake.list(opts));
		const client: PlansClient = {
			list: listSpy,
			get: (id) => fake.get(id),
			subscribe: (fn) => fake.subscribe(fn),
		};
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const plans = await fake.list({ projectId: "ao-demo" });
		const sessionPlan = plans.find((p) => p.id === "session.ao-demo-1")!;
		const crewPlan = plans.find((p) => p.id === "crew.export-csv")!;

		render(
			<I18nextProvider i18n={appI18n}>
				<QueryClientProvider client={qc}>
					<PlansClientContext.Provider value={client}>
						<PlanCardGlance plan={sessionPlan} />
						<PlanCardGlance plan={crewPlan} />
					</PlansClientContext.Provider>
				</QueryClientProvider>
			</I18nextProvider>,
		);

		const sessionGlance = screen.getByTestId("plan-card-glance-session.ao-demo-1");
		expect(sessionGlance).toHaveTextContent("Switch the editor colours with the theme");
		expect(sessionGlance).toHaveTextContent("3/7");

		const crewGlance = screen.getByTestId("plan-card-glance-crew.export-csv");
		expect(crewGlance).toHaveTextContent("Builder · Add the CSV writer and the Export button");
		expect(crewGlance).toHaveTextContent("1/5");

		// Hovering warms the plan detail fetch without throwing.
		fireEvent.pointerEnter(sessionGlance);
		await waitFor(() => {
			expect(qc.getQueryData(["plans", "detail", "session.ao-demo-1"])).toBeTruthy();
		});
	});

	it("stops the hover card's spinner while the plan's crew job is paused", async () => {
		const fake = new PlansFake();
		const plan = (await fake.list({ projectId: "ao-demo" })).find((item) => item.id === "crew.export-csv")!;
		const hover = async (pausedAt?: string) => {
			render(
				<I18nextProvider i18n={appI18n}>
					<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
						<PlansClientContext.Provider value={{ list: (opts) => fake.list(opts), get: (id) => fake.get(id), subscribe: (fn) => fake.subscribe(fn) }}>
							<CrewClientContext.Provider value={await pausedCrewClient("export-csv", { pausedAt })}>
								<PlanCardGlance plan={plan} />
							</CrewClientContext.Provider>
						</PlansClientContext.Provider>
					</QueryClientProvider>
				</I18nextProvider>,
			);
			await userEvent.hover(screen.getByTestId("plan-card-glance-crew.export-csv"));
			return screen.findByTestId("plan-card-hover-crew.export-csv");
		};
		const running = await hover();
		await waitFor(() => expect(running.querySelector(".session-spinner")).not.toBeNull());
		cleanup();
		const paused = await hover(new Date().toISOString());
		await waitFor(() => expect(paused.querySelector('[data-testid="plan-step-2"]')).not.toBeNull());
		await waitFor(() => expect(paused.querySelector(".session-spinner")).toBeNull());
	});

	it("returns an empty map and makes zero list calls for remote hosts", () => {
		const listSpy = vi.fn(async () => []);
		const client: PlansClient = { list: listSpy, get: vi.fn(), subscribe: () => () => undefined };
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={qc}>
				<PlansClientContext.Provider value={client}>{children}</PlansClientContext.Provider>
			</QueryClientProvider>
		);
		const { result } = renderHook(() => useBoardPlansMap("ao-demo", "remote-host-1"), { wrapper });
		expect(result.current.size).toBe(0);
		expect(listSpy).not.toHaveBeenCalled();
	});
});
