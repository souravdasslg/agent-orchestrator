// Fork addition (Crew). The Crew line under a project in the sidebar, first
// above its sessions, while the project has a crew job open: the faces on the
// job, then "Waiting for you" with the amber question mark when a plan waits
// for the user's yes, or how many members are busy. It opens the job's room.
// Built like a session row (same height, pill, highlight and tree arm).
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCrewStatus } from "../../hooks/useCrew";
import { crewUiEnabled } from "../../lib/crew/crew-flag";
import { cn } from "../../lib/utils";
import type { CrewProjectStatus } from "../../types/crew";
import { CLOUD_PROJECT_KIND, isScratchpadWorkspace, STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import { NavRowHighlight } from "../NavRowHighlight";
import { SessionMarkerIcon } from "../SessionMarkerGlyph";
import { Pressable } from "../ui/pressable";
import { CrewFaceStack } from "./CrewFace";

/** The session row's hit area past its tree arm (Sidebar's TREE_ROW_HIT_CLASS). */
const TREE_ROW_HIT_CLASS = "before:absolute before:inset-y-0 before:right-full before:w-(--tree-indent) before:content-['']";

/** A crew works in a local project's own repository: not a standalone chat or scratchpad, nor a shared, remote or cloud project. */
export function crewProjectEligible(workspace: Pick<WorkspaceSummary, "id" | "hostId" | "kind" | "shared" | "standaloneAgent">): boolean {
	return workspace.id !== STANDALONE_WORKSPACE_ID && !isScratchpadWorkspace(workspace) && !workspace.shared && !workspace.hostId && workspace.kind !== CLOUD_PROJECT_KIND;
}

/** The project's Crew line, or null when crews are off, the project can't have one, or no job is open. */
export function useCrewSidebarRow(workspace: WorkspaceSummary, tree: boolean): ReactNode {
	const enabled = crewUiEnabled() && crewProjectEligible(workspace);
	const status = useCrewStatus([workspace.id], enabled).data?.get(workspace.id);
	if (!enabled || !status || status.openJobs === 0) return null;
	return <CrewSidebarRow projectId={workspace.id} projectName={workspace.name} status={status} tree={tree} />;
}

export function CrewSidebarRow({ projectId, projectName, status, tree }: {
	projectId: string;
	projectName: string;
	status: CrewProjectStatus;
	tree: boolean;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const active = useRouterState({ select: (state) => state.location.pathname === `/projects/${projectId}/crew` });
	const working = status.busy.filter((member) => member.state === "working").length;
	return (
		<div className={cn(tree ? "sidebar-tree-item" : "pl-0.5", "pt-1")} data-crew-sidebar-row={projectId}>
			<div className={cn("group/nav-row relative flex h-8 w-full items-center rounded-lg hover:text-foreground", active && "text-foreground")}>
				<NavRowHighlight active={active} />
				<Pressable
					aria-current={active ? "page" : undefined}
					aria-label={t("crew.sidebar.open", { project: projectName })}
					className={cn(
						"relative z-[1] flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg py-0 pr-2 text-left text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring",
						tree ? cn("pl-0.5", TREE_ROW_HIT_CLASS) : "pl-1.5",
					)}
					onClick={() => void navigate({ to: "/projects/$projectId/crew", params: { projectId } })}
					type="button"
				>
					<CrewFaceStack members={status.members} size="xs" ringClassName={active ? "ring-sidebar-accent" : "ring-sidebar"} />
					<span className={cn("shrink-0", active || status.waitingForYou ? "text-foreground" : "text-muted-foreground group-hover/nav-row:text-foreground")}>
						{t("crew.panel.title")}
					</span>
					{/* The note gives way first, so "Crew" always reads whole. */}
					{status.waitingForYou ? (
						<span className="ml-auto flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-crew-sidebar-waiting="">
							<span className="truncate">{t("crew.state.waiting")}</span>
							<span className="inline-flex size-3 shrink-0 items-center justify-center" aria-hidden="true"><SessionMarkerIcon marker="input" /></span>
						</span>
					) : working > 0 ? (
						<span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{t("crew.sidebar.busy", { n: working })}</span>
					) : null}
				</Pressable>
			</div>
		</div>
	);
}
