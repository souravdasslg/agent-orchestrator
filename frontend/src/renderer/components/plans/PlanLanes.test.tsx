// Fork addition (Plans). Tests PlanLanes rendering, next highlight, and item selection.

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PlanStage } from "../../lib/plans/plans-types";
import { PlanLanes } from "./PlanLanes";

const sampleStages: PlanStage[] = [
	{
		title: "Stage A",
		subtitle: "cart rules",
		done: 1,
		total: 2,
		items: [
			{ index: 1, text: "Audit tax calculation", fullText: "Audit tax calculation across currencies", checked: true },
			{ index: 2, text: "Add coupon validation", fullText: "Add coupon validation edge cases", checked: false, next: true },
		],
	},
	{
		title: "Stage B",
		subtitle: "rollout",
		done: 0,
		total: 1,
		items: [{ index: 3, text: "Enable for 10% traffic", fullText: "Enable for 10% traffic slice", checked: false }],
	},
];

describe("PlanLanes", () => {
	it("renders stage lanes, marks ticked and next items, and fires onSelectItem", () => {
		const onSelect = vi.fn();
		render(<PlanLanes stages={sampleStages} selectedIndex={2} onSelectItem={onSelect} />);

		expect(screen.getByTestId("plan-lane-0")).toHaveTextContent("Stage A");
		expect(screen.getByTestId("plan-lane-0")).toHaveTextContent("1/2");
		expect(screen.getByTestId("plan-lane-1")).toHaveTextContent("Stage B");
		expect(screen.getByTestId("plan-lane-item-1")).toHaveAttribute("data-checked", "true");
		expect(screen.getByTestId("plan-lane-item-2")).toHaveAttribute("data-next", "true");
		expect(screen.getByTestId("plan-lane-item-2")).toHaveAttribute("data-selected", "true");

		fireEvent.click(screen.getByTestId("plan-lane-item-3"));
		expect(onSelect).toHaveBeenCalledWith(sampleStages[1].items[0]);
	});
});
