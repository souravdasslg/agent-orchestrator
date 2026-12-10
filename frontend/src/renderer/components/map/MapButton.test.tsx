import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../ui/tooltip";

const navigateMock = vi.fn();
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigateMock,
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock("../../lib/crew/crew-scope", () => ({
	crewAvailable: () => true,
	whenCrew: <T,>(live: T) => live,
}));

import { useMapButton } from "./MapButton";

function Harness({ projectId }: { projectId: string }) {
	const btn = useMapButton(projectId, undefined, { id: projectId, kind: "git" } as never);
	return <TooltipProvider>{btn}</TooltipProvider>;
}

describe("MapButton", () => {
	it("navigates to /projects/$projectId/map when clicked", async () => {
		navigateMock.mockReset();
		const user = userEvent.setup();
		render(<Harness projectId="demo-proj" />);
		const button = screen.getByTestId("map-button");
		await user.click(button);
		expect(navigateMock).toHaveBeenCalledWith({
			to: "/projects/$projectId/map",
			params: { projectId: "demo-proj" },
		});
	});
});
