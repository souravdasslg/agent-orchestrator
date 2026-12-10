// Fork addition (Plans). Tests PlanFlow DAG layout, parallel & join labels,
// activeForm rendering, and cycle/missing-id fallback to plain list.

import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import { appI18n } from "../../i18n/instance";
import type { PlanEdge, PlanTimedStep } from "../../lib/plans/plans-types";
import { layoutTaskFlow, PlanFlow } from "./PlanFlow";

const dagSteps: PlanTimedStep[] = [
	{ index: 1, taskId: "1", text: "Task 1", status: "completed", addedAtRevision: 1 },
	{ index: 2, taskId: "2", text: "Task 2", status: "completed", addedAtRevision: 1 },
	{ index: 3, taskId: "3", text: "Task 3", activeForm: "Building engine…", status: "in_progress", addedAtRevision: 1 },
	{ index: 4, taskId: "4", text: "Task 4", activeForm: "Building UI…", status: "in_progress", addedAtRevision: 1 },
	{ index: 5, taskId: "5", text: "Task 5", status: "pending", addedAtRevision: 1 },
];

const dagEdges: PlanEdge[] = [
	{ fromId: "1", toId: "3" },
	{ fromId: "2", toId: "4" },
	{ fromId: "3", toId: "5" },
	{ fromId: "4", toId: "5" },
];

describe("PlanFlow", () => {
	it("places tasks into columns by blockedBy depth with parallel and join annotations", () => {
		const layout = layoutTaskFlow(dagSteps, dagEdges);
		expect(layout.byId.get("1")?.col).toBe(0);
		expect(layout.byId.get("2")?.col).toBe(0);
		expect(layout.byId.get("3")?.col).toBe(1);
		expect(layout.byId.get("4")?.col).toBe(1);
		expect(layout.byId.get("5")?.col).toBe(2);
		expect(layout.parallelCol?.col).toBe(1);
		expect(layout.joinNode?.id).toBe("5");

		render(
			<I18nextProvider i18n={appI18n}>
				<PlanFlow steps={dagSteps} edges={dagEdges} nowMs={Date.now()} />
			</I18nextProvider>,
		);
		expect(screen.getByTestId("plan-flow")).toBeInTheDocument();
		expect(screen.getByTestId("plan-flow-parallel-label")).toHaveTextContent("Runs side by side");
		expect(screen.getByTestId("plan-flow-join-label")).toHaveTextContent("#3");
		expect(screen.getByTestId("plan-flow-node-3")).toHaveTextContent("Building engine…");
	});

	it("falls back to plain chain with a note when cycleDetected is true", () => {
		render(
			<I18nextProvider i18n={appI18n}>
				<PlanFlow
					steps={dagSteps.slice(0, 2)}
					edges={[]}
					cycleDetected
					graphNote="Task dependencies contain a cycle; shown as a list."
					nowMs={Date.now()}
				/>
			</I18nextProvider>,
		);
		expect(screen.getByTestId("plan-flow-fallback")).toHaveTextContent("contain a cycle");
		expect(screen.getByTestId("plan-chain")).toBeInTheDocument();
	});
});
