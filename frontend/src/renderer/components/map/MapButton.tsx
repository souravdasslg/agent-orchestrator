// Fork addition (Map). The board's Map button beside Studio, behind the same
// whenCrew hook as useStudioButton.
import { useNavigate } from "@tanstack/react-router";
import { Map as MapIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { crewAvailable, whenCrew } from "../../lib/crew/crew-scope";
import { mapBridge, useMapWindow } from "../../lib/map/map-window";
import type { WorkspaceSummary } from "../../types/workspace";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

function useMapButtonLive(
	projectId: string | undefined,
	hostId: string | undefined,
	workspace: WorkspaceSummary | undefined,
): ReactNode {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const possible = Boolean(projectId) && !hostId && crewAvailable(workspace);
	const mapWin = useMapWindow();
	if (!projectId || !possible) return null;
	const popped = mapWin.projectId === projectId;

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className="inline-flex">
					<Button
						type="button"
						size="sm"
						variant="quiet"
						data-priority="secondary"
						data-testid="map-button"
						aria-pressed={popped || undefined}
						onClick={() => {
							if (popped) void mapBridge()?.focus();
							else void navigate({ to: "/projects/$projectId/map", params: { projectId } });
						}}
					>
						<MapIcon className="size-icon-md" aria-hidden="true" />
						<span data-compact-label="">{t("map.button")}</span>
					</Button>
				</span>
			</TooltipTrigger>
			<TooltipContent side="bottom">
				{popped ? (
					<span>
						{t("map.inItsOwnWindow")}
						<br />
						<span className="text-muted-foreground">{t("map.bringForward")}</span>
					</span>
				) : (
					t("map.open")
				)}
			</TooltipContent>
		</Tooltip>
	);
}

/** The board's Map button; nothing where crews are off or the project is remote/cloud. */
export const useMapButton: typeof useMapButtonLive = whenCrew(useMapButtonLive, () => null);
