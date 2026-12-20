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

function renderRunGraph(detail: ReturnType<typeof buildStructuredCsvExportPlan>, client = makeFakeClient()) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return {
		client,
		...render(
			<QueryClientProvider client={qc}>
				<PlansClientContext.Provider value={client}>
					<RunGraphView detail={detail} />
				</PlansClientContext.Provider>
			</QueryClientProvider>,
		),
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
});
