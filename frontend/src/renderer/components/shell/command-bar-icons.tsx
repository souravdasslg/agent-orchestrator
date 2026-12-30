import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, Gauge } from "@/components/app-icons";
import { findSession, titleHighlights, type CommandItem } from "../../lib/command-palette";
import { plansEnabled } from "../../lib/plans/plans-flag";
import { useTeamLink } from "../../lib/team/team-link";
import { getSessionRowIndicator, isSessionRowWorkingIndicator } from "../../lib/session-presentation";
import type { ForkCommandBarMeta } from "../../lib/shell/command-bar";
import { classifySessionNeedsYou } from "../../lib/shell/needs-you";
import { sessionsByIdFrom } from "../../lib/shell/sessions-by-id";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { CrewFaceStack } from "../crew/CrewFace";
import { CommandShortcut } from "../ui/command";
import { useSidebarRunningPlansCount } from "./ShellSidebar";
import { shellMenuIcon } from "./menus/ShellMenuEntries";
import { ShellIcons } from "./shell-icons";
import "./overlays.css";

const SEAT_FALLBACK_LOOKS: Readonly<Record<string, string>> = {
	captain: "violet.conductor",
	designer: "rose.artist",
	builder: "emerald.builder",
	qa: "amber.inspector",
	reviewer: "blue.reviewer",
	pm: "gold.pianist",
};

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
					<CommandShortcut keys={["↵"]} variant="caps" />
					<span>{t("shell.command.footerOpen")}</span>
				</span>
			) : null}
			{isRoot && typedQuery ? (
				<span className="inline-flex shrink-0 items-center gap-1.5">
					<CommandShortcut keys={[isMac ? "⌘" : "Ctrl", "↵"]} variant="caps" />
					<span>{t("shell.command.footerShowAll")}</span>
				</span>
			) : isRoot ? (
				<span data-bhq-cmd-tip="true" className="min-w-0 truncate text-muted-foreground">
					{t("shell.command.typeToSearch")}
				</span>
			) : null}
			<span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
				<CommandShortcut keys={["esc"]} variant="caps" />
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
	const teamName = useTeamLink((state) => state.link?.name);
	const sessionsById = useMemo(() => sessionsByIdFrom(enabled ? workspaces : EMPTY_WORKSPACES), [enabled, workspaces]);
	const crewJobsById = useMemo(() => {
		const map = new Map<string, CrewJob>();
		if (!enabled) return map;
		for (const jobs of Object.values(needsYou.crewJobsByProject)) {
			for (const job of jobs) {
				map.set(job.id, job);
			}
		}
		return map;
	}, [enabled, needsYou.crewJobsByProject]);
	return useMemo(
		() =>
			enabled
				? {
						needsYouCount: needsYou.count,
						plansCount,
						pullRequestsCount,
						teamName,
						crewJobsByProject: needsYou.crewJobsByProject,
						sessionsById,
						crewJobsById,
						copyPath,
					}
				: undefined,
		[copyPath, crewJobsById, enabled, needsYou.count, needsYou.crewJobsByProject, plansCount, pullRequestsCount, sessionsById, teamName],
	);
}

function findCrewJobById(
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>> | undefined,
	jobId: string,
): CrewJob | undefined {
	if (!crewJobsByProject) return undefined;
	for (const jobs of Object.values(crewJobsByProject)) {
		const found = jobs.find((job) => job.id === jobId);
		if (found) return found;
	}
	return undefined;
}

export function ForkSessionStatusGlyph({ session }: { session: WorkspaceSession }) {
	const needsYou = classifySessionNeedsYou(session);
	if (needsYou?.reasonKey === "askedQuestion") {
		return <span className="bhq-ov-q" aria-hidden="true">?</span>;
	}
	if (needsYou?.reasonKey === "ciFailing" || needsYou?.reasonKey === "mergeConflicts") {
		return <ShellIcons.CircleX className="size-icon-sm bhq-ov-fail" aria-hidden="true" />;
	}
	if (needsYou?.reasonKey === "needsReview") {
		return <ShellIcons.GitPullRequest className="size-icon-sm bhq-ov-review" aria-hidden="true" />;
	}
	const indicator = getSessionRowIndicator(session);
	if (isSessionRowWorkingIndicator(indicator) || session.status === "working") {
		return <span className="bhq-ov-spin" aria-hidden="true" />;
	}
	return <Check className="size-icon-sm bhq-ov-ok" aria-hidden="true" />;
}

export function renderForkCommandLead({
	item,
	workspaces,
	crewJobsByProject,
	sessionsById,
	crewJobsById,
}: {
	item: CommandItem;
	workspaces?: readonly WorkspaceSummary[];
	crewJobsByProject?: Readonly<Record<string, readonly CrewJob[]>>;
	sessionsById?: ReadonlyMap<string, WorkspaceSession>;
	crewJobsById?: ReadonlyMap<string, CrewJob>;
}): ReactNode | undefined {
	if (item.id.startsWith("crew-job:")) {
		const jobId = item.id.slice("crew-job:".length);
		const job = crewJobsById?.get(jobId) ?? findCrewJobById(crewJobsByProject, jobId);
		const seatIds = (job?.seats ?? []).map((seat) => seat.memberId).slice(0, 2);
		const members = (seatIds.length > 0 ? seatIds : ["captain", "designer"]).map((id) => ({
			name: id,
			look: SEAT_FALLBACK_LOOKS[id] ?? "violet.conductor",
		}));
		return (
			<span className="inline-flex shrink-0 items-center" data-bhq-crew-faces="true" aria-hidden="true">
				<CrewFaceStack members={members} max={2} ringClassName="ring-popover" />
			</span>
		);
	}
	if (item.id.startsWith("session:")) {
		const sessionId = item.id.slice("session:".length);
		const session =
			sessionsById?.get(sessionId) ??
			(workspaces ? findSession(workspaces as WorkspaceSummary[], sessionId)?.session : undefined);
		if (session) {
			return <ForkSessionStatusGlyph session={session} />;
		}
	}
	return forkCommandIcon(item);
}

function renderMatchedText(text: string, query: string) {
	const spans = query ? titleHighlights(query, text) : [];
	if (spans.length === 0) return text;
	const parts: { text: string; hit: boolean }[] = [];
	let cursor = 0;
	for (const { start, end } of spans) {
		if (start < cursor || end > text.length || start >= end) continue;
		if (start > cursor) parts.push({ text: text.slice(cursor, start), hit: false });
		parts.push({ text: text.slice(start, end), hit: true });
		cursor = end;
	}
	if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
	return parts.map((part, index) =>
		part.hit ? (
			<span key={index} data-bhq-match="true">
				{part.text}
			</span>
		) : (
			<span key={index}>{part.text}</span>
		),
	);
}

export function ForkCommandTitle({
	text,
	query,
	contentMatch,
	isContentGroup,
}: {
	text: string;
	query: string;
	contentMatch?: boolean;
	isContentGroup: boolean;
}) {
	if (isContentGroup && text.includes(":")) {
		const idx = text.lastIndexOf(":");
		return (
			<>
				{text.slice(0, idx)}
				<span className="text-muted-foreground">{text.slice(idx)}</span>
			</>
		);
	}
	return <>{contentMatch ? text : renderMatchedText(text, query)}</>;
}

export function ForkCommandSubtitle({
	subtitle,
	query,
	pathSubtitle,
}: {
	subtitle: string;
	query: string;
	pathSubtitle: boolean;
}) {
	const { t } = useTranslation();
	if (pathSubtitle) {
		return (
			<span
				dir="rtl"
				data-bhq-cmd-subtitle="true"
				className="min-w-0 truncate text-left text-muted-foreground"
			>
				<bdi>{renderMatchedText(subtitle, query)}</bdi>
			</span>
		);
	}
	const needsYouTag = t("shell.command.needsYouTag");
	const suffix = ` · ${needsYouTag}`;
	if (subtitle.endsWith(suffix)) {
		const prefix = subtitle.slice(0, -suffix.length);
		return (
			<span data-bhq-cmd-subtitle="true" className="min-w-0 truncate text-muted-foreground">
				{renderMatchedText(prefix, query)}
				{" · "}
				<span data-bhq-needs-you-tag="true">{needsYouTag}</span>
			</span>
		);
	}
	return (
		<span data-bhq-cmd-subtitle="true" className="min-w-0 truncate text-muted-foreground">
			{renderMatchedText(subtitle, query)}
		</span>
	);
}

export function ForkCommandTrailing({
	item,
	keys,
	opensPicker,
	isMac,
}: {
	item: CommandItem;
	keys?: readonly string[];
	opensPicker: boolean;
	isMac: boolean;
}) {
	if (item.id === "fork-show-all-results") {
		return <CommandShortcut keys={[isMac ? "⌘" : "Ctrl", "↵"]} variant="caps" />;
	}
	const isWarnState = item.id === "fork-go-needs-you";
	const showState = Boolean(item.state) && !opensPicker;
	if (!showState && !keys && !opensPicker) return null;
	return (
		<span className="inline-flex shrink-0 items-center gap-2">
			{showState ? (
				<span
					data-bhq-cmd-state="true"
					data-bhq-state-tone={isWarnState ? "warn" : undefined}
					className="shrink-0 text-caption tabular-nums text-muted-foreground"
				>
					{item.state}
				</span>
			) : null}
			{keys ? <CommandShortcut keys={keys} variant="caps" /> : null}
			{opensPicker ? (
				<span className="flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
					{item.state}
					<ChevronRight className="size-icon-sm" aria-hidden="true" />
				</span>
			) : null}
		</span>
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
	if (item.id === "fork-go-team") return <ShellIcons.Users aria-hidden="true" />;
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
