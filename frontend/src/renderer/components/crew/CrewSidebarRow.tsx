// Fork addition (Crew). The Crew line under a project in the sidebar, first
// above its sessions, while the project has a crew job open: the faces on the
// job, then "Waiting for you" with the amber question mark when a plan waits
// for the user's yes, or how many members are busy. It opens the job that
// waits for the user, else the newest open one.
// Built like a session row (same height, pill, highlight and tree arm).
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCrewStatus } from "../../hooks/useCrew";
import { crewAvailable, whenCrew } from "../../lib/crew/crew-scope";
import { cn } from "../../lib/utils";
import type { CrewProjectStatus } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { NavRowHighlight } from "../NavRowHighlight";
import { SessionMarkerIcon } from "../SessionMarkerGlyph";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../ui/context-menu";
import { Pressable } from "../ui/pressable";
import { CrewFaceStack } from "./CrewFace";

/** The session row's hit area past its tree arm (Sidebar's TREE_ROW_HIT_CLASS). */
const TREE_ROW_HIT_CLASS = "before:absolute before:inset-y-0 before:right-full before:w-(--tree-indent) before:content-['']";

function useCrewSidebarRowLive(workspace: WorkspaceSummary, tree: boolean): ReactNode {
	const enabled = crewAvailable(workspace);
	const status = useCrewStatus(workspace.id, enabled).data;
	if (!enabled || !status || status.openJobs === 0) return null;
	return <CrewSidebarRow projectId={workspace.id} projectName={workspace.name} status={status} tree={tree} />;
}

/** The project's Crew line, or null when crews are off, the project can't have one, its engine runs no jobs, or no job is open. */
export const useCrewSidebarRow: typeof useCrewSidebarRowLive = whenCrew(useCrewSidebarRowLive, () => null);

export function CrewSidebarRow({ projectId, projectName, status, tree }: {
	projectId: string;
	projectName: string;
	status: CrewProjectStatus;
	tree: boolean;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const active = useRouterState({ select: (state) => state.location.pathname === `/projects/${projectId}/crew` });
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div className={cn(tree ? "sidebar-tree-item pt-1" : "mx-2")} data-crew-sidebar-row={projectId}>
					<div className={cn("group/nav-row relative flex w-full items-center rounded-[7px] hover:text-foreground", tree ? "h-8" : "h-[28px]", active && "bg-[var(--color-interactive-active)] text-foreground")}>
						{!active ? <NavRowHighlight active={false} /> : null}
						<Pressable
							aria-current={active ? "page" : undefined}
							aria-label={t("crew.sidebar.open", { project: projectName })}
							className={cn(
								"relative z-[1] flex min-w-0 flex-1 items-center gap-1.5 rounded-[7px] py-0 pr-2 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring",
								tree ? cn("h-8 pl-0.5 text-sm", TREE_ROW_HIT_CLASS) : "h-[28px] pl-[34px] text-[12.5px] font-[450]",
							)}
							onClick={() => void navigate({ to: "/projects/$projectId/crew", params: { projectId } })}
							type="button"
						>
							<CrewFaceStack members={status.members} max={3} ringClassName={active ? "ring-sidebar-accent" : "ring-sidebar"} />
							<span className={cn("shrink-0", active || status.waitingForYou ? "text-foreground" : "text-[var(--shell-row-text,var(--muted-foreground))] group-hover/nav-row:text-foreground")}>
								{t("crew.panel.title")}
							</span>
							{status.waitingForYou ? (
								<span className="flex min-w-0 items-center gap-1 text-[12px] text-[var(--color-status-in-review)]" data-crew-sidebar-waiting="">
									<span className="truncate">{`· ${t("crew.state.waiting")}`}</span>
									<span className="inline-flex size-3 shrink-0 items-center justify-center" aria-hidden="true"><SessionMarkerIcon marker="input" /></span>
								</span>
							) : status.working > 0 ? (
								<span className="ml-auto min-w-0 truncate text-[12px] text-muted-foreground">{t("crew.sidebar.busy", { n: status.working })}</span>
							) : null}
						</Pressable>
					</div>
				</div>
			</ContextMenuTrigger>
			<ContextMenuContent>
				<ContextMenuItem onSelect={() => void navigate({ to: "/projects/$projectId/crew", params: { projectId } })}>
					{t("studio.openRoom", "Open the room")}
				</ContextMenuItem>
				<ContextMenuItem onSelect={() => void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId } })}>
					{t("crew.manage.openCrewPage", "Open crew page")}
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}
