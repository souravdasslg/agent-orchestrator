// Fork addition (Crew). An icon button of the Studio, named by its tooltip.
import type { ReactNode } from "react";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

export function StudioIconAction({ label, pressed, onClick, children, testId, size = "icon-sm", side = "bottom" }: {
	label: string;
	pressed?: boolean;
	onClick: () => void;
	children: ReactNode;
	testId?: string;
	size?: "icon-sm" | "icon";
	side?: "bottom" | "left";
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button type="button" size={size} variant="quiet" aria-label={label} aria-pressed={pressed} data-testid={testId} onClick={onClick}>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent side={side}>{label}</TooltipContent>
		</Tooltip>
	);
}
