import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Gauge } from "@/components/app-icons";
import type { CommandItem } from "../../lib/command-palette";
import { plansEnabled } from "../../lib/plans/plans-flag";
import type { ForkCommandBarMeta } from "../../lib/shell/command-bar";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import type { WorkspaceSummary } from "../../types/workspace";
import { CommandShortcut } from "../ui/command";
import { useSidebarRunningPlansCount } from "./ShellSidebar";
import { shellMenuIcon } from "./menus/ShellMenuEntries";
import { ShellIcons } from "./shell-icons";

export function ForkCommandFooter({
	hasSelection,
	isRoot,
	typedQuery,
	isMac,
}: {
	hasSelection: boolean;
	isRoot: boolean;
	typedQuery: string;
	isMac: boolean;
}) {
	const { t } = useTranslation();
	return (
		<>
			<span className="inline-flex shrink-0 items-center gap-1.5">
				<CommandShortcut keys={["↑", "↓"]} variant="caps" />
				<span>{t("shell.command.footerMove")}</span>
			</span>
			{hasSelection ? (
				<span className="inline-flex shrink-0 items-center gap-1.5">
					<CommandShortcut keys={["Enter"]} variant="caps" />
					<span>{t("shell.command.footerOpen")}</span>
				</span>
			) : null}
			{isRoot && typedQuery ? (
				<span className="inline-flex shrink-0 items-center gap-1.5">
					<CommandShortcut keys={[isMac ? "⌘" : "Ctrl", "Enter"]} variant="caps" />
					<span>{t("shell.command.footerShowAll")}</span>
				</span>
			) : isRoot ? (
				<span className="min-w-0 truncate text-passive">{t("shell.command.typeToSearch")}</span>
			) : null}
			<span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
				<CommandShortcut keys={["Esc"]} variant="caps" />
				<span>{isRoot ? t("shell.command.footerClose") : t("command.back")}</span>
			</span>
		</>
	);
}

const EMPTY_WORKSPACES: readonly WorkspaceSummary[] = [];

export function useForkCommandBarMeta(
	workspaces: readonly WorkspaceSummary[],
	enabled: boolean,
	copyPath: (path: string) => void,
): ForkCommandBarMeta | undefined {
	const needsYou = useNeedsYouForWorkspaces(enabled ? workspaces : EMPTY_WORKSPACES);
	const plansCount = useSidebarRunningPlansCount(enabled && plansEnabled());
	const pullRequestsCount = useMemo(
		() => needsYou.items.filter((item) => item.group === "review").length,
		[needsYou.items],
	);
	return useMemo(
		() =>
			enabled
				? {
						needsYouCount: needsYou.count,
						plansCount,
						pullRequestsCount,
						crewJobsByProject: needsYou.crewJobsByProject,
						copyPath,
					}
				: undefined,
		[copyPath, enabled, needsYou.count, needsYou.crewJobsByProject, plansCount, pullRequestsCount],
	);
}

export function forkCommandIcon(item: CommandItem): ReactNode | undefined {
	if (item.icon || item.status) return undefined;
	if (item.id === "fork-go-home") return <ShellIcons.House aria-hidden="true" />;
	if (item.id === "fork-go-needs-you") return <ShellIcons.MessageCircleQuestionMark aria-hidden="true" />;
	if (item.id === "fork-go-plans") return <ShellIcons.ListChecks aria-hidden="true" />;
	if (item.id === "fork-go-pull-requests") return <ShellIcons.GitPullRequest aria-hidden="true" />;
	if (item.id === "fork-go-automations") return <ShellIcons.CalendarSync aria-hidden="true" />;
	if (item.id === "fork-go-artifacts") return <ShellIcons.Shapes aria-hidden="true" />;
	if (item.id === "fork-go-archive" || item.id.startsWith("fork-go-archive:")) {
		return <ShellIcons.Archive aria-hidden="true" />;
	}
	if (item.id === "fork-go-settings") return <ShellIcons.Settings aria-hidden="true" />;
	if (item.id === "fork-go-usage") return <Gauge aria-hidden="true" />;
	if (item.id === "fork-show-all-results") return <ShellIcons.Search aria-hidden="true" />;
	if (item.id.startsWith("fork-go-board:") || item.id === "project-action:project-board") {
		return shellMenuIcon("square-kanban");
	}
	if (item.id.startsWith("fork-go-map:") || item.id === "project-action:project-map") {
		return shellMenuIcon("map");
	}
	if (item.id.startsWith("fork-go-studio:") || item.id === "project-action:project-studio") {
		return shellMenuIcon("building");
	}
	if (item.id.startsWith("fork-go-crew:") || item.id === "project-action:project-crew") {
		return shellMenuIcon("users");
	}
	if (item.id.startsWith("fork-project-settings:") || item.id === "project-action:project-settings") {
		return shellMenuIcon("sliders");
	}
	if (item.id.endsWith(":new-session") || item.id === "current-new-session" || item.id === "current-new-quick-session" || item.id === "project-action:project-new-session") {
		return shellMenuIcon("plus");
	}
	if (item.id.endsWith(":open-lead") || item.id === "project-action:project-open-lead") {
		return shellMenuIcon("message-square");
	}
	if (item.id.endsWith(":copy-path") || item.id === "project-action:project-copy-path") {
		return shellMenuIcon("copy");
	}
	if (item.id.startsWith("crew-job:")) return shellMenuIcon("users");
	if (item.id === "project-action:project-pin") return shellMenuIcon("pin");
	if (item.id === "project-action:project-remove") return shellMenuIcon("trash");
	if (item.id === "project-action:project-archive") return shellMenuIcon("archive");
	if (item.id.startsWith("project:")) return <ShellIcons.FolderGit2 aria-hidden="true" />;
	return undefined;
}
