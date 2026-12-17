import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/shell/shell-flag", () => ({
	shellEnabled: () => true,
}));

import { BridgeHorizon } from "../components/fork/BridgeHorizon";
import { BridgePanel } from "../components/fork/BridgePanel";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "../components/ui/tabs";

afterEach(() => {
	cleanup();
});

describe("Bridge primitive wrappers and slot hooks", () => {
	it("renders BridgePanel with outer frame tone and inner face", () => {
		const { container } = render(
			<BridgePanel tone="amber" faceClassName="p-4">
				<span>Needs review</span>
			</BridgePanel>,
		);
		const frame = container.querySelector("[data-bhq-panel]");
		const face = container.querySelector("[data-bhq-panel-face]");
		expect(frame).toHaveAttribute("data-bhq-tone", "amber");
		expect(face).toBeInTheDocument();
		expect(face).toHaveTextContent("Needs review");
	});

	it("renders BridgeHorizon as an aria-hidden backdrop marker", () => {
		const { container } = render(<BridgeHorizon />);
		const horizon = container.querySelector("[data-bhq-horizon]");
		expect(horizon).toBeInTheDocument();
		expect(horizon).toHaveAttribute("aria-hidden", "true");
	});

	it("attaches data-slot, data-variant, and data-size hooks on core UI primitives", () => {
		render(
			<div>
				<Button variant="destructive" size="sm">Remove</Button>
				<Checkbox aria-label="Select item" />
				<Badge variant="warning">Needs you</Badge>
				<Tabs defaultValue="chat">
					<TabsList variant="segmented">
						<TabsTrigger value="chat">Chat</TabsTrigger>
						<TabsTrigger value="terminal">Terminal</TabsTrigger>
					</TabsList>
				</Tabs>
				<Popover open>
					<PopoverTrigger asChild>
						<button type="button">Open</button>
					</PopoverTrigger>
					<PopoverContent>Details</PopoverContent>
				</Popover>
			</div>,
		);

		const button = screen.getByRole("button", { name: "Remove" });
		expect(button).toHaveAttribute("data-slot", "button");
		expect(button).toHaveAttribute("data-variant", "destructive");
		expect(button).toHaveAttribute("data-size", "sm");

		const checkbox = screen.getByRole("checkbox", { name: "Select item" });
		expect(checkbox).toHaveAttribute("data-slot", "checkbox");

		const badge = screen.getByText("Needs you");
		expect(badge).toHaveAttribute("data-slot", "badge");
		expect(badge).toHaveAttribute("data-variant", "warning");

		const tablist = screen.getByRole("tablist");
		expect(tablist).toHaveAttribute("data-slot", "tabs-list");
		expect(tablist).toHaveAttribute("data-variant", "segmented");

		const tab = screen.getByRole("tab", { name: "Chat" });
		expect(tab).toHaveAttribute("data-slot", "tabs-trigger");
		expect(tab).toHaveAttribute("data-variant", "segmented");

		expect(document.querySelector('[data-slot="popover-content"]')).toHaveTextContent("Details");
	});
});
