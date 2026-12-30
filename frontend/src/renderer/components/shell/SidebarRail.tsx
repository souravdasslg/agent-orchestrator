// Fork addition (Shell). The 48px collapsed icon rail: 32px squares with 16px
// icons, hairline divider, project tiles with amber/blue corner dots, Settings
// at the bottom, and tooltips on every square.

import type { ReactNode } from "react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { projectAvatarKey, useProjectAvatars } from "../../hooks/useProjectAvatars";
import { projectCounts } from "../../lib/shell/rollups";
import { cn } from "../../lib/utils";
import type { CrewJob } from "../../types/crew";
import { STANDALONE_PROJECT_KIND, type WorkspaceSummary } from "../../types/workspace";
import { ProjectIcon } from "../ProjectIcon";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ShellIcons } from "./shell-icons";
import type { SidebarMenuItemId } from "./SidebarMenu";
import "./shell.css";

export interface ShellSidebarRailProps {
	activeItem: SidebarMenuItemId | "";
	activeProjectId?: string;
	needsYouCount: number;
	pullRequestsCount?: number;
	crewJobsByProject?: Readonly<Record<string, readonly CrewJob[]>>;
	plansEnabled?: boolean;
	runningPlansCount?: number;
	teamWorkingCount?: number;
	workspaces: WorkspaceSummary[];
	onHome: () => void;
	onNeedsYou: () => void;
	onSearch: () => void;
	onPlans?: () => void;
	onPullRequests: () => void;
	onAutomations: () => void;
	onArtifacts: () => void;
	/** Set once a team is connected. */
	onTeam?: () => void;
	onSelectProject: (projectId: string) => void;
	onOpenSettings: () => void;
}

function RailSquare({
	label,
	active = false,
	dot,
	onClick,
	children,
}: {
	label: string;
	active?: boolean;
	dot?: "needs" | "working";
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					aria-label={label}
					data-active={active ? "true" : undefined}
					onClick={onClick}
					className={cn(
						"relative mx-auto mb-0.5 grid size-8 place-items-center rounded-md transition-none select-none",
						active
							? "bg-[var(--color-interactive-active)] text-foreground"
							: "text-muted-foreground hover:bg-[var(--color-interactive-hover)] hover:text-foreground",
					)}
				>
					{children}
					{dot ? (
						<span
							aria-hidden="true"
							data-rail-dot={dot}
							className={cn(
								"pointer-events-none absolute right-[5px] top-[5px] size-[7px] rounded-full shadow-[0_0_0_2px_var(--sidebar)]",
								dot === "needs" ? "bg-[var(--color-status-in-review)]" : "bg-[var(--color-status-working)]",
							)}
						/>
					) : null}
				</button>
			</TooltipTrigger>
			<TooltipContent side="right">{label}</TooltipContent>
		</Tooltip>
	);
}

export function ShellSidebarRail({
	activeItem,
	activeProjectId,
	needsYouCount,
	pullRequestsCount = 0,
	crewJobsByProject,
	plansEnabled = false,
	runningPlansCount = 0,
	teamWorkingCount = 0,
	workspaces,
	onHome,
	onNeedsYou,
	onSearch,
	onPlans,
	onPullRequests,
	onAutomations,
	onArtifacts,
	onTeam,
	onSelectProject,
	onOpenSettings,
}: ShellSidebarRailProps) {
	const { t } = useTranslation();
	const avatars = useProjectAvatars(workspaces);
	const projects = useMemo(
		() => workspaces.filter((w) => w.kind !== STANDALONE_PROJECT_KIND && !w.standaloneAgent),
		[workspaces],
	);

	const needsLabel =
		needsYouCount > 0
			? t("shell.rail.needsYouCount", { count: needsYouCount, defaultValue: "Needs you · {{count}}" })
			: t("shell.menu.needsYou", "Needs you");
	const plansLabel =
		runningPlansCount > 0
			? t("plans.nav.railRunning", { count: runningPlansCount, defaultValue: "Plans · {{count}} running" })
			: t("plans.nav.label", "Plans");
	const pullRequestsLabel =
		pullRequestsCount > 0
			? t("shell.sidebar.railPullRequestsCount", { count: pullRequestsCount, defaultValue: "Pull requests · {{count}}" })
			: t("shell.sidebar.pullRequests", "Pull requests");

	return (
		<div className="flex min-h-0 w-[48px] shrink-0 flex-1 flex-col pt-1.5" data-testid="shell-sidebar-rail">
			<div className="flex-1 overflow-y-auto">
				<RailSquare label={t("shell.menu.home", "Home")} active={activeItem === "home"} onClick={onHome}>
					<ShellIcons.House size={16} />
				</RailSquare>
				<RailSquare
					label={needsLabel}
					active={activeItem === "needs"}
					dot={needsYouCount > 0 ? "needs" : undefined}
					onClick={onNeedsYou}
				>
					<ShellIcons.MessageCircleQuestionMark size={16} />
				</RailSquare>
				<RailSquare label={t("shell.menu.search", "Search")} active={activeItem === "search"} onClick={onSearch}>
					<ShellIcons.Search size={16} />
				</RailSquare>
				{plansEnabled && onPlans ? (
					<RailSquare
						label={plansLabel}
						active={activeItem === "plans"}
						dot={runningPlansCount > 0 ? "working" : undefined}
						onClick={onPlans}
					>
						<ShellIcons.ListChecks size={16} />
					</RailSquare>
				) : null}
				<RailSquare
					label={pullRequestsLabel}
					active={activeItem === "prs"}
					dot={pullRequestsCount > 0 ? "needs" : undefined}
					onClick={onPullRequests}
				>
					<ShellIcons.GitPullRequest size={16} />
				</RailSquare>
				<RailSquare label={t("shell.menu.automations", "Automations")} active={activeItem === "automations"} onClick={onAutomations}>
					<ShellIcons.CalendarSync size={16} />
				</RailSquare>
				<RailSquare label={t("shell.menu.artifacts", "Artifacts")} active={activeItem === "artifacts"} onClick={onArtifacts}>
					<ShellIcons.Shapes size={16} />
				</RailSquare>
				{onTeam ? (
					<RailSquare label={t("team.title")} active={activeItem === "team"} dot={teamWorkingCount > 0 ? "working" : undefined} onClick={onTeam}>
						<ShellIcons.Users className="size-icon-md" />
					</RailSquare>
				) : null}

				{projects.length > 0 ? <div className="mx-3 my-2.5 h-px bg-border" /> : null}

				{projects.map((workspace) => {
					const counts = projectCounts(workspace, crewJobsByProject?.[workspace.id]);
					const dot = counts.needsYou > 0 ? "needs" : counts.working > 0 ? "working" : undefined;
					return (
						<RailSquare
							key={workspace.id}
							label={workspace.name}
							active={activeProjectId === workspace.id}
							dot={dot}
							onClick={() => onSelectProject(workspace.id)}
						>
							<ProjectIcon
								avatarUrl={avatars.get(projectAvatarKey(workspace))}
								name={workspace.name}
								seed={workspace.path || workspace.id}
								expanded={false}
								className="size-4"
							/>
						</RailSquare>
					);
				})}
			</div>

			<div className="border-t border-border py-2">
				<RailSquare label={t("shell.settings", "Settings")} onClick={onOpenSettings}>
					<ShellIcons.Settings size={16} />
				</RailSquare>
			</div>
		</div>
	);
}
