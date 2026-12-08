// Fork addition (Crew). The board's Studio button: shows the project's crew
// floor in place of the board. While the floor is in its own window it reads
// "In its own window", pressed, and brings that window forward.
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Building2, SquareArrowOutUpRight } from "@/components/app-icons";
import { useCrewJobsAvailable } from "../../hooks/useCrew";
import { crewAvailable, whenCrew } from "../../lib/crew/crew-scope";
import { studioBridge, useStudioWindow } from "../../lib/studio/studio-window";
import type { WorkspaceSummary } from "../../types/workspace";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

function useStudioButtonLive(projectId: string | undefined, hostId: string | undefined, workspace: WorkspaceSummary | undefined): ReactNode {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const possible = Boolean(projectId) && !hostId && crewAvailable(workspace);
	const available = useCrewJobsAvailable(projectId ?? "", possible) === true && possible;
	const studio = useStudioWindow();
	if (!projectId || !available) return null;
	const popped = studio.projectId === projectId;
	const label = popped ? t("studio.inItsOwnWindow") : t("studio.button");
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className="inline-flex">
					<Button
						type="button"
						size="sm"
						variant="quiet"
						data-priority="secondary"
						data-testid="studio-button"
						aria-pressed={popped || undefined}
						onClick={() => {
							if (popped) void studioBridge()?.focus();
							else void navigate({ to: "/projects/$projectId/studio", params: { projectId } });
						}}
					>
						{popped ? <SquareArrowOutUpRight className="size-icon-md" aria-hidden="true" /> : <Building2 className="size-icon-md" aria-hidden="true" />}
						<span data-compact-label="">{label}</span>
					</Button>
				</span>
			</TooltipTrigger>
			<TooltipContent side="bottom">{popped ? t("studio.bringForward") : t("studio.open")}</TooltipContent>
		</Tooltip>
	);
}

/** The board's Studio button; nothing where crews are off, the project can't have a crew, or its engine runs no jobs. */
export const useStudioButton: typeof useStudioButtonLive = whenCrew(useStudioButtonLive, () => null);
