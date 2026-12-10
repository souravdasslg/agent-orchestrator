// Fork addition (Shell). The sharp-list sidebar primary navigation menu:
// Home, Search, Needs you, Automations, Artifacts (plus Threads/Bots when enabled).
// Fork exception to DESIGN.md: plain numeric counts on Needs you and Artifacts (approved 9 Dec).

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { ShellIcons } from "./shell-icons";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import "./shell.css";

export type SidebarMenuItemId = "home" | "search" | "needs" | "plans" | "automations" | "artifacts" | "threads" | "bots";

export interface SidebarMenuProps {
	activeItem: SidebarMenuItemId | "";
	searchShortcut?: string;
	needsYouCount: number;
	plansEnabled?: boolean;
	runningPlansCount?: number;
	artifactsCount?: number;
	threadsSupported?: boolean;
	unreadThreadsCount?: number;
	botsEnabled?: boolean;
	onHome: () => void;
	onSearch: () => void;
	onNeedsYou: () => void;
	onPlans?: () => void;
	onAutomations: () => void;
	onArtifacts: () => void;
	onThreads?: () => void;
	onBots?: () => void;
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
				"group/menu-row relative mx-2 flex h-[30px] w-[calc(100%-16px)] items-center gap-[10px] rounded-[7px] pl-[10px] pr-[8px] text-left text-[13px] font-medium leading-none transition-none select-none",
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
			{end ? <span className="relative z-[1] flex shrink-0 items-center gap-2 text-[12px]">{end}</span> : null}
		</button>
	);
}

export function SidebarMenu({
	activeItem,
	searchShortcut,
	needsYouCount,
	plansEnabled = false,
	runningPlansCount = 0,
	artifactsCount = 0,
	threadsSupported = false,
	unreadThreadsCount = 0,
	botsEnabled = false,
	onHome,
	onSearch,
	onNeedsYou,
	onPlans,
	onAutomations,
	onArtifacts,
	onThreads,
	onBots,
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
				id="search"
				active={activeItem === "search"}
				icon={<ShellIcons.Search size={16} />}
				label={t("shell.menu.search", "Search")}
				end={
					searchShortcut ? (
						<span className="text-[11.5px] tracking-[0.5px] text-[var(--shell-faint)]">{searchShortcut}</span>
					) : undefined
				}
				onClick={onSearch}
			/>
			<MenuRow
				id="needs"
				active={activeItem === "needs"}
				icon={<ShellIcons.MessageCircleQuestionMark size={16} />}
				label={t("shell.menu.needsYou", "Needs you")}
				end={
					needsYouCount > 0 ? (
						<span className="shell-tabular text-[12px] font-semibold text-[var(--color-status-in-review)]">
							{needsYouCount}
						</span>
					) : undefined
				}
				onClick={onNeedsYou}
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
								className="shell-tabular inline-flex items-center gap-[3px] text-[12px] text-[var(--color-status-working)]"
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
				end={
					artifactsCount > 0 ? (
						<span className="shell-tabular text-[12px] text-[var(--shell-faint)]">{artifactsCount}</span>
					) : undefined
				}
				onClick={onArtifacts}
			/>
			{threadsSupported && onThreads ? (
				<MenuRow
					id="threads"
					active={activeItem === "threads"}
					icon={<ShellIcons.MessagesSquare size={16} />}
					label={t("shell.menu.threads", "Threads")}
					end={
						unreadThreadsCount > 0 ? (
							<span className="shell-tabular text-[12px] text-[var(--shell-faint)]">{unreadThreadsCount}</span>
						) : undefined
					}
					onClick={onThreads}
				/>
			) : null}
			{botsEnabled && onBots ? (
				<MenuRow
					id="bots"
					active={activeItem === "bots"}
					icon={<ShellIcons.Bot size={16} />}
					label={t("shell.menu.bots", "Bots")}
					onClick={onBots}
				/>
			) : null}
		</nav>
	);
}
