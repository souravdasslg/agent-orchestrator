import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PlansClientContext, type PlansClient } from "../../lib/plans/plans-client";
import {
	buildFixtureStepEvidence,
	buildStructuredCsvExportPlan,
} from "../../lib/plans/structured-plan-fixtures";
import { RunGraphView } from "./RunGraph";

function makeFakeClient(overrides: Partial<PlansClient> = {}): PlansClient {
	return {
		list: async () => [],
		get: async (id) => buildStructuredCsvExportPlan("running", { id }),
		subscribe: () => () => {},
		getStepEvidence: async (planId, stepId) => buildFixtureStepEvidence(planId, stepId),
		approveStructuredPlan: vi.fn(async () => {}),
		decideStructuredCheck: vi.fn(async () => {}),
		sendBackStructuredStep: vi.fn(async () => {}),
		...overrides,
	};
}

type RunGraphDetail = ReturnType<typeof buildStructuredCsvExportPlan>;

function runGraphTree(detail: RunGraphDetail, client: PlansClient, qc: QueryClient) {
	return (
		<QueryClientProvider client={qc}>
			<PlansClientContext.Provider value={client}>
				<RunGraphView detail={detail} />
			</PlansClientContext.Provider>
		</QueryClientProvider>
	);
}

function renderRunGraph(detail: RunGraphDetail, client = makeFakeClient()) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return {
		client,
		...render(runGraphTree(detail, client, qc)),
	};
}

describe("RunGraphView", () => {
	it("shows waiting banner, features bar, drafted spec panel, and calls approve", async () => {
		const detail = buildStructuredCsvExportPlan("waiting");
		const approveStructuredPlan = vi.fn(async () => {});
		renderRunGraph(detail, makeFakeClient({ approveStructuredPlan }));

		expect(screen.getByTestId("run-graph-waiting-banner")).toBeTruthy();
		expect(screen.getByTestId("run-graph-features-bar")).toBeTruthy();
		expect(screen.getByTestId("run-graph-draft-spec-panel")).toBeTruthy();
		expect(screen.getByTestId("run-graph-node-step-1")).toBeTruthy();
		expect(screen.getByTestId("run-graph-node-step-6")).toBeTruthy();

		fireEvent.click(screen.getByTestId("run-graph-approve"));
		await waitFor(() => expect(approveStructuredPlan).toHaveBeenCalledWith(detail.id));
	});

	it("shows failed gate banner with Accept anyway and Send back actions", async () => {
		const detail = buildStructuredCsvExportPlan("failed");
		const decideStructuredCheck = vi.fn(async () => {});
		const sendBackStructuredStep = vi.fn(async () => {});
		renderRunGraph(detail, makeFakeClient({ decideStructuredCheck, sendBackStructuredStep }));

		expect(screen.getByTestId("run-graph-failed-banner")).toBeTruthy();
		expect(screen.getByTestId("run-graph-step-detail")).toBeTruthy();

		fireEvent.click(screen.getByTestId("run-graph-accept-anyway"));
		await waitFor(() => expect(decideStructuredCheck).toHaveBeenCalledWith(detail.id, `${detail.id}-c5`, "accept"));

		fireEvent.click(screen.getByTestId("run-graph-send-back"));
		await waitFor(() => expect(sendBackStructuredStep).toHaveBeenCalledWith(detail.id, "step-4", undefined));
	});

	it("shows finished banner and toggles the reviewer pass panel", () => {
		const detail = buildStructuredCsvExportPlan("finished");
		renderRunGraph(detail);

		expect(screen.getByTestId("run-graph-finished-banner")).toBeTruthy();
		fireEvent.click(screen.getByTestId("run-graph-read-review"));
		expect(screen.getByTestId("run-graph-review-panel")).toBeTruthy();
	});

	it("preserves step selection across live updates, requires all steps for requirement progress, and surfaces mutation errors", async () => {
		const detail = buildStructuredCsvExportPlan("running");
		detail.structuredPlan!.steps[0]!.state = "checked";
		detail.structuredPlan!.steps[0]!.requirements = ["F-12 R-1"];
		detail.structuredPlan!.steps[1]!.state = "running";
		detail.structuredPlan!.steps[1]!.requirements = ["F-12 R-1"];

		const approveStructuredPlan = vi.fn(async () => {
			throw new Error("approval rejected");
		});
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const client = makeFakeClient({ approveStructuredPlan });
		const tree = (next: RunGraphDetail) => runGraphTree(next, client, qc);
		const { rerender } = render(tree(detail));

		// Multi-step requirement F-12 R-1 must NOT count as checked while step-2 is still running.
		const fbar = screen.getByTestId("run-graph-features-bar");
		expect(fbar.textContent).not.toContain("1 of 1");

		// Pick step-1 explicitly; an SSE step state update must NOT hijack selection away from step-1.
		fireEvent.click(screen.getByTestId("run-graph-node-step-1"));
		expect(screen.getByTestId("run-graph-step-detail").textContent).toContain(detail.structuredPlan!.steps[0]!.title);

		const nextDetail = structuredClone(detail);
		nextDetail.structuredPlan!.steps[2]!.state = "failed";
		rerender(tree(nextDetail));
		expect(screen.getByTestId("run-graph-step-detail").textContent).toContain(detail.structuredPlan!.steps[0]!.title);

		// Surface mutation errors in an alert banner.
		const waiting = buildStructuredCsvExportPlan("waiting");
		rerender(tree(waiting));
		fireEvent.click(screen.getByTestId("run-graph-approve"));
		expect((await screen.findByTestId("run-graph-action-error")).textContent).toContain("approval rejected");
	});
});
