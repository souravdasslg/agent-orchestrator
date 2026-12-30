// Fork addition (Shell). The sharp-list sidebar primary navigation menu:
// Home, Needs you, Search, Plans, Pull requests, Automations, Artifacts, and
// Team once one is connected.

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { ShellIcons } from "./shell-icons";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import "./shell.css";

export type SidebarMenuItemId = "home" | "needs" | "search" | "plans" | "prs" | "automations" | "artifacts" | "team";

export interface SidebarMenuProps {
	activeItem: SidebarMenuItemId | "";
	searchShortcut?: string;
	needsYouCount: number;
	plansEnabled?: boolean;
	runningPlansCount?: number;
	pullRequestsCount?: number;
	/** Teammates at work, known while the Team page is open. */
	teamWorkingCount?: number;
	onHome: () => void;
	onNeedsYou: () => void;
	onSearch: () => void;
	onPlans?: () => void;
	onPullRequests: () => void;
	onAutomations: () => void;
	onArtifacts: () => void;
	/** Set once a team is connected. */
	onTeam?: () => void;
}

interface MenuRowProps {
	id: SidebarMenuItemId;
	active: boolean;
	icon: ReactNode;
	label: string;
	end?: ReactNode;
	onClick: () => void;
	testId?: string;
}

function MenuRow({ id, active, icon, label, end, onClick, testId }: MenuRowProps) {
	return (
		<button
			type="button"
			data-testid={testId ?? `shell-menu-${id}`}
			data-active={active ? "true" : undefined}
			aria-current={active ? "page" : undefined}
			onClick={onClick}
			className={cn(
				!active && NAV_ROW_HIGHLIGHT_HOST_CLASS,
				"group/menu-row relative mx-2 flex h-[30px] w-[calc(100%-16px)] items-center gap-[10px] rounded-md pl-[10px] pr-[8px] text-left text-control font-medium leading-none transition-none select-none",
				active ? "bg-[var(--color-interactive-active)] text-foreground" : "text-[var(--shell-row-text)]",
			)}
		>
			{!active ? <NavRowHighlight /> : null}
			<span
				aria-hidden="true"
				className={cn(
					"relative z-[1] flex size-4 shrink-0 items-center justify-center",
					active ? "text-foreground" : "text-muted-foreground",
				)}
			>
				{icon}
			</span>
			<span className="relative z-[1] min-w-0 flex-1 truncate">{label}</span>
			{end ? <span className="relative z-[1] flex shrink-0 items-center gap-2 text-xs">{end}</span> : null}
		</button>
	);
}

export function SidebarMenu({
	activeItem,
	searchShortcut,
	needsYouCount,
	plansEnabled = false,
	runningPlansCount = 0,
	pullRequestsCount = 0,
	teamWorkingCount = 0,
	onHome,
	onNeedsYou,
	onSearch,
	onPlans,
	onPullRequests,
	onAutomations,
	onArtifacts,
	onTeam,
}: SidebarMenuProps) {
	const { t } = useTranslation();

	return (
		<nav aria-label={t("shell.menu.aria", "Primary navigation")} className="flex flex-col gap-0 pt-1" data-testid="shell-sidebar-menu">
			<MenuRow
				id="home"
				active={activeItem === "home"}
				icon={<ShellIcons.House size={16} />}
				label={t("shell.menu.home", "Home")}
				onClick={onHome}
			/>
			<MenuRow
				id="needs"
				active={activeItem === "needs"}
				icon={<ShellIcons.MessageCircleQuestionMark size={16} />}
				label={t("shell.menu.needsYou", "Needs you")}
				end={
					needsYouCount > 0 ? (
						<span
							className="shell-tabular text-xs font-semibold text-[var(--color-status-in-review)]"
							data-testid="shell-menu-needs-count"
						>
							{needsYouCount}
						</span>
					) : undefined
				}
				onClick={onNeedsYou}
			/>
			<MenuRow
				id="search"
				active={activeItem === "search"}
				icon={<ShellIcons.Search size={16} />}
				label={t("shell.menu.search", "Search")}
				end={
					searchShortcut ? (
						<span className="text-xs tracking-[0.5px] text-[var(--shell-faint)]">{searchShortcut}</span>
					) : undefined
				}
				onClick={onSearch}
			/>
			{plansEnabled && onPlans ? (
				<MenuRow
					id="plans"
					active={activeItem === "plans"}
					icon={<ShellIcons.ListChecks size={16} />}
					label={t("plans.nav.label", "Plans")}
					end={
						runningPlansCount > 0 ? (
							<span
								className="shell-tabular inline-flex items-center gap-[3px] text-xs text-[var(--color-status-working)]"
								data-testid="shell-menu-plans-count"
							>
								<ShellIcons.LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" />
								{runningPlansCount}
							</span>
						) : undefined
					}
					onClick={onPlans}
				/>
			) : null}
			<MenuRow
				id="prs"
				active={activeItem === "prs"}
				icon={<ShellIcons.GitPullRequest size={16} />}
				label={t("shell.sidebar.pullRequests", "Pull requests")}
				end={
					pullRequestsCount > 0 ? (
						<span className="shell-tabular text-xs text-[var(--shell-faint)]" data-testid="shell-menu-prs-count">
							{pullRequestsCount}
						</span>
					) : undefined
				}
				onClick={onPullRequests}
			/>
			<MenuRow
				id="automations"
				active={activeItem === "automations"}
				icon={<ShellIcons.CalendarSync size={16} />}
				label={t("shell.menu.automations", "Automations")}
				onClick={onAutomations}
			/>
			<MenuRow
				id="artifacts"
				active={activeItem === "artifacts"}
				icon={<ShellIcons.Shapes size={16} />}
				label={t("shell.menu.artifacts", "Artifacts")}
				onClick={onArtifacts}
			/>
			{onTeam ? (
				<MenuRow
					id="team"
					active={activeItem === "team"}
					icon={<ShellIcons.Users className="size-icon-md" />}
					label={t("team.title")}
					end={
						teamWorkingCount > 0 ? (
							<span className="shell-tabular text-xs text-[var(--color-status-working)]" data-testid="shell-menu-team-count">
								{teamWorkingCount}
							</span>
						) : undefined
					}
					onClick={onTeam}
				/>
			) : null}
		</nav>
	);
}
