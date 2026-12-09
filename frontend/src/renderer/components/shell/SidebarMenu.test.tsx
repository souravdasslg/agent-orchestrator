// Fork addition (Shell): unit tests for SidebarMenu rows, counts, and actions.

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SidebarMenu } from "./SidebarMenu";

describe("SidebarMenu", () => {
	it("renders all five primary menu rows with counts and hides Needs you count at 0", () => {
		const handlers = {
			onHome: vi.fn(),
			onSearch: vi.fn(),
			onNeedsYou: vi.fn(),
			onAutomations: vi.fn(),
			onArtifacts: vi.fn(),
		};
		const { rerender } = render(
			<SidebarMenu
				activeItem="home"
				searchShortcut="⌘K"
				needsYouCount={3}
				artifactsCount={12}
				{...handlers}
			/>,
		);

		expect(screen.getByRole("button", { name: /Home/ })).toBeTruthy();
		expect(screen.getByRole("button", { name: /Search/ }).textContent).toContain("⌘K");
		expect(screen.getByRole("button", { name: /Needs you/ }).textContent).toContain("3");
		expect(screen.getByRole("button", { name: /Automations/ })).toBeTruthy();
		expect(screen.getByRole("button", { name: /Artifacts/ }).textContent).toContain("12");

		fireEvent.click(screen.getByRole("button", { name: /Search/ }));
		expect(handlers.onSearch).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByRole("button", { name: /Needs you/ }));
		expect(handlers.onNeedsYou).toHaveBeenCalledOnce();

		rerender(
			<SidebarMenu
				activeItem="home"
				searchShortcut="⌘K"
				needsYouCount={0}
				artifactsCount={0}
				{...handlers}
			/>,
		);
		expect(screen.getByRole("button", { name: /Needs you/ }).textContent).not.toContain("0");
		expect(screen.getByRole("button", { name: /Artifacts/ }).textContent).not.toContain("0");
	});
});
