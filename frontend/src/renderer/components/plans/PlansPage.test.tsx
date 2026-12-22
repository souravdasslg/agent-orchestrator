// Fork addition (Plans). Tests PlansPage frame, grouped list, session chain,
// time strip, detail panel, step selection, and Show older toggle.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n/instance";
import { type CrewClient, CrewClientContext } from "../../lib/crew/crew-client";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import { PlansFake } from "../../lib/plans/plans-fake";
import { usePageEscape } from "../../lib/shell/page-escape";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card";
import { pausedCrewClient } from "./paused-crew-client";
import { buildStructuredCsvExportPlan } from "../../lib/plans/structured-plan-fixtures";
import { PlanDetail } from "./PlanDetail";
import { PlansPage } from "./PlansPage";

function renderPlansPage(props: Partial<Parameters<typeof PlansPage>[0]> = {}, overrides: Partial<PlansClient> = {}, crew?: CrewClient) {
	const fake = new PlansFake();
	const client: PlansClient = {
		list: (opts) => fake.list(opts),
		get: (id) => fake.get(id),
		subscribe: (fn) => fake.subscribe(fn),
		...overrides,
	};
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const page = <PlansPage {...props} />;
	const view = render(
		<I18nextProvider i18n={appI18n}>
			<QueryClientProvider client={qc}>
				<PlansClientContext.Provider value={client}>
					{crew ? <CrewClientContext.Provider value={crew}>{page}</CrewClientContext.Provider> : page}
				</PlansClientContext.Provider>
			</QueryClientProvider>
		</I18nextProvider>,
	);
	return { ...view, fake };
}

describe("PlansPage", () => {
	it("renders grouped list, session chain, time strip, and step detail panel", async () => {
		const onOpenTarget = vi.fn();
		const onPopOut = vi.fn();
		renderPlansPage({ onOpenTarget, onPopOut });

		await waitFor(() => {
			expect(screen.getByTestId("plan-row-session.ao-demo-1")).toBeInTheDocument();
			expect(screen.getByTestId("plan-time-strip")).toBeInTheDocument();
			expect(screen.getByTestId("plan-chain")).toBeInTheDocument();
		});

		// Active step 4 is selected by default and shown in the detail panel.
		expect(screen.getByTestId("plan-step-4")).toHaveAttribute("data-selected", "true");
		expect(screen.getByTestId("plan-detail")).toHaveTextContent("Switch the editor colours with the theme");
		expect(screen.getByTestId("plan-detail")).toHaveTextContent("Plan revisions");

		// Clicking step 2 updates the detail panel selection.
		fireEvent.click(screen.getByTestId("plan-step-2"));
		expect(screen.getByTestId("plan-step-2")).toHaveAttribute("data-selected", "true");
		expect(screen.getByTestId("plan-detail")).toHaveTextContent("Add a dark palette to tokens.css");

		// Open the session button forwards project and session IDs.
		fireEvent.click(screen.getByTestId("plans-open-session"));
		expect(onOpenTarget).toHaveBeenCalledWith({ kind: "session", projectId: "ao-demo", sessionId: "ao-demo-1" });

		// Pop out button forwards selected plan ID.
		fireEvent.click(screen.getByTestId("plans-pop-out"));
		expect(onPopOut).toHaveBeenCalledWith("session.ao-demo-1");
	});

	it.each(["session.ao-demo-1", "ctasks.workspace-build"])("stops counting time on the finished plan %s whose step was left open", async (id) => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			const plan = await new PlansFake().get(id);
			const finished = { ...plan, state: "finished" as const, updatedAt: new Date().toISOString() };
			expect(finished.steps?.some((step) => step.startedAt && !step.endedAt)).toBe(true);
			renderPlansPage({ initialPlanId: id }, { get: async () => finished });
			await waitFor(() => expect(document.querySelector(".plans-canvas-t2 .plans-num")).not.toBeNull());
			const before = document.querySelector(".plans-canvas-t2")!.textContent;
			await act(async () => void (await vi.advanceTimersByTimeAsync(5 * 60_000)));
			expect(document.querySelector(".plans-canvas-t2")!.textContent).toBe(before);
		} finally {
			vi.useRealTimers();
		}
	});

	it.each(["chain", "run graph"])("stands still while the plan's crew job is paused, and moves again once it runs: %s", async (kind) => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			const plan = kind === "chain" ? await new PlansFake().get("crew.export-csv") : { ...buildStructuredCsvExportPlan("running"), id: "crew.export-csv", jobId: "export-csv" };
			const moving = '.plans-canvas .session-spinner, .plans-detail .session-spinner, .rg-edge[data-state="live"]';
			const watch = async (crew: CrewClient) => {
				const view = renderPlansPage({ initialPlanId: "crew.export-csv" }, { get: async () => plan }, crew);
				await waitFor(() => expect(document.querySelector(".plans-canvas")?.textContent).toContain(plan.title));
				await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
				const text = () => `${document.querySelector(".plans-canvas")!.textContent}${document.querySelector(".plans-detail")?.textContent}`;
				const before = text();
				await act(async () => void (await vi.advanceTimersByTimeAsync(5 * 60_000)));
				const seen = { ticks: text() !== before, spins: document.querySelector(moving) !== null };
				view.unmount();
				return { seen, before };
			};
			const pausedAt = new Date().toISOString();
			const paused = await watch(await pausedCrewClient("export-csv", { pausedAt }));
			expect(paused.seen).toEqual({ ticks: false, spins: false });
			const openedLater = await watch(await pausedCrewClient("export-csv", { pausedAt }));
			expect(openedLater.before).toBe(paused.before);
			expect((await watch(await pausedCrewClient("export-csv", { pausedAt: undefined }))).seen).toEqual({ ticks: true, spins: true });
		} finally {
			vi.useRealTimers();
		}
	});

	it("reveals older Claude Code plans when Show older is clicked", async () => {
		renderPlansPage();
		await waitFor(() => {
			expect(screen.getByTestId("plans-show-older")).toBeInTheDocument();
		});

		expect(screen.queryByTestId("plan-row-cplan.older-migration")).not.toBeInTheDocument();
		fireEvent.click(screen.getByTestId("plans-show-older"));

		await waitFor(() => {
			expect(screen.getByTestId("plan-row-cplan.older-migration")).toBeInTheDocument();
		});
	});

	it("switches between crew chains, Claude Code plan lanes, and task flowcharts", async () => {
		const onOpenTarget = vi.fn();
		renderPlansPage({ onOpenTarget });

		await waitFor(() => {
			expect(screen.getByTestId("plan-row-crew.export-csv")).toBeInTheDocument();
		});

		// Crew job: handoff label, editing holder, standby Reviewer note, crew session note, Open crew session.
		fireEvent.click(screen.getByTestId("plan-row-crew.export-csv"));
		await waitFor(() => {
			expect(screen.getByTestId("plan-handoff-label")).toHaveTextContent("Captain handed over to Builder");
		});
		expect(screen.getByTestId("plan-step-2")).toHaveTextContent("Builder is editing");
		expect(screen.getByTestId("plan-step-4")).toHaveTextContent("Reviewer is called last");
		expect(screen.getByTestId("plan-detail")).toHaveTextContent("From the crew session");
		expect(screen.getByTestId("plans-open-room")).toHaveTextContent("Open crew session");
		fireEvent.click(screen.getByTestId("plans-open-room"));
		expect(onOpenTarget).toHaveBeenCalledWith({ kind: "room", projectId: "ao-demo", jobId: "export-csv" });

		// Claude Code plan file: stage lanes.
		fireEvent.click(screen.getByTestId("plan-row-cplan.release-checklist"));
		await waitFor(() => {
			expect(screen.getByTestId("plan-lanes")).toBeInTheDocument();
		});

		// Claude Code task list: flowchart with parallel nodes.
		fireEvent.click(screen.getByTestId("plan-row-ctasks.workspace-build"));
		await waitFor(() => {
			expect(screen.getByTestId("plan-flow")).toBeInTheDocument();
		});
	});

	it("pressing Escape with an open hover card closes the card only and leaves the page on the next Escape", async () => {
		const onLeave = vi.fn();
		function Harness() {
			usePageEscape({ onNavigateBack: onLeave });
			return (
				<HoverCard defaultOpen>
					<HoverCardTrigger asChild>
						<button type="button">Trigger</button>
					</HoverCardTrigger>
					<HoverCardContent>
						<div data-testid="plans-esc-card">Card preview</div>
					</HoverCardContent>
				</HoverCard>
			);
		}
		render(<Harness />);
		await waitFor(() => {
			expect(screen.getByTestId("plans-esc-card")).toBeInTheDocument();
		});

		fireEvent.keyDown(window, { key: "Escape" });
		expect(onLeave).not.toHaveBeenCalled();
		await waitFor(() => {
			expect(screen.queryByTestId("plans-esc-card")).not.toBeInTheDocument();
		});

		fireEvent.keyDown(window, { key: "Escape" });
		expect(onLeave).toHaveBeenCalledOnce();
	});

	it("groups plans into Waiting for you, Running, Finished today, and filters by project", async () => {
		const onProjectChange = vi.fn();
		renderPlansPage({
			projects: [
				{ id: "ao-demo", name: "ao-demo" },
				{ id: "docs-site", name: "docs-site" },
			],
			onProjectChange,
		});

		await waitFor(() => {
			expect(screen.getByTestId("plans-group-waiting")).toBeInTheDocument();
			expect(screen.getByTestId("plans-group-running")).toBeInTheDocument();
			expect(screen.getByTestId("plans-group-finished")).toBeInTheDocument();
		});

		expect(screen.getByTestId("plans-group-waiting")).toHaveTextContent("Waiting for you");
		expect(screen.getByTestId("plans-group-waiting")).toHaveTextContent("ao-demo · Plan needs your yes");
		expect(screen.getByTestId("plans-group-running")).toHaveTextContent("Running");
		expect(screen.getByTestId("plans-group-finished")).toHaveTextContent("Finished today");
		expect(screen.getByTestId("plans-project-filter")).toHaveTextContent("All projects");
	});

	it("renders +N added steps cleanly in Japanese without duplicating the number", async () => {
		const prevLang = appI18n.language;
		await appI18n.changeLanguage("ja");
		try {
			render(
				<I18nextProvider i18n={appI18n}>
					<PlanDetail
						plan={{
							id: "session.ja-test",
							source: "session",
							title: "JA test",
							state: "running",
							done: 0,
							total: 3,
							revision: 2,
							steps: [{ index: 1, text: "Step 1", status: "in_progress", addedAtRevision: 1 }],
							revisions: [
								{ revision: 1, recordedAt: "2026-12-10T14:00:00Z", stepCount: 1, added: 0, dropped: 0 },
								{ revision: 2, recordedAt: "2026-12-10T14:02:00Z", stepCount: 3, added: 2, dropped: 0 },
							],
						}}
						nowMs={Date.parse("2026-12-10T14:03:00Z")}
					/>
				</I18nextProvider>,
			);
			const detail = screen.getByTestId("plan-detail");
			expect(detail).toHaveTextContent("+2 ステップ");
			expect(detail.textContent).not.toContain("+2 +2");
		} finally {
			await appI18n.changeLanguage(prevLang);
		}
	});
});
