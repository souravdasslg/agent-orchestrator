// Fork addition (Plans). Tests PlansPage frame, grouped list, session chain,
// time strip, detail panel, step selection, and Show older toggle.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n/instance";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import { PlansFake } from "../../lib/plans/plans-fake";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card";
import { PlanDetail } from "./PlanDetail";
import { handlePlansEscapeKey, PlansPage } from "./PlansPage";

function renderPlansPage(props: Partial<Parameters<typeof PlansPage>[0]> = {}) {
	const fake = new PlansFake();
	const client: PlansClient = {
		list: (opts) => fake.list(opts),
		get: (id) => fake.get(id),
		subscribe: (fn) => fake.subscribe(fn),
	};
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const view = render(
		<I18nextProvider i18n={appI18n}>
			<QueryClientProvider client={qc}>
				<PlansClientContext.Provider value={client}>
					<PlansPage {...props} />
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
			expect(screen.getByTestId("plan-row-session.dark-mode-toggle")).toBeInTheDocument();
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
		expect(onPopOut).toHaveBeenCalledWith("session.dark-mode-toggle");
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

		// Crew job: handoff label, pen holder, standby Reviewer note, room note, Open the room.
		fireEvent.click(screen.getByTestId("plan-row-crew.export-csv"));
		await waitFor(() => {
			expect(screen.getByTestId("plan-handoff-label")).toHaveTextContent("Captain handed the pen to Builder");
		});
		expect(screen.getByTestId("plan-step-2")).toHaveTextContent("Builder holds the pen");
		expect(screen.getByTestId("plan-step-4")).toHaveTextContent("Reviewer is called at the end");
		expect(screen.getByTestId("plan-detail")).toHaveTextContent("From the room");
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
			useEffect(() => {
				const onKeyDown = (ev: KeyboardEvent) => handlePlansEscapeKey(ev, onLeave);
				window.addEventListener("keydown", onKeyDown);
				return () => window.removeEventListener("keydown", onKeyDown);
			}, []);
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
