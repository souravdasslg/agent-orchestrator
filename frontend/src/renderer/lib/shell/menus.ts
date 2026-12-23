import type { AppShortcutId } from "../../../shared/shortcuts";
import type { MessageKey } from "../../i18n";

export type ShellMenuIconName =
	| "plus"
	| "message-square"
	| "messages-square"
	| "square-kanban"
	| "map"
	| "building"
	| "users"
	| "file-text"
	| "archive"
	| "copy"
	| "pin"
	| "pin-off"
	| "sliders"
	| "trash"
	| "open-external"
	| "pencil"
	| "git-fork"
	| "code"
	| "git-pull-request"
	| "git-branch"
	| "link";

export interface ShellMenuActionItem {
	kind: "item";
	id: string;
	labelKey: MessageKey;
	icon: ShellMenuIconName;
	accelerator?: string;
	shortcutId?: AppShortcutId;
	hint?: string;
	count?: number;
	enabled: boolean;
	disabledReasonKey?: MessageKey;
	disabledReason?: string;
	destructive?: boolean;
	action?: () => void;
}

export interface ShellMenuSubmenuItem {
	kind: "submenu";
	id: string;
	labelKey: MessageKey;
	icon: ShellMenuIconName;
	enabled: boolean;
	disabledReasonKey?: MessageKey;
}

export interface ShellMenuSeparatorItem {
	kind: "separator";
	id: string;
}

export type ShellMenuItem = ShellMenuActionItem | ShellMenuSubmenuItem | ShellMenuSeparatorItem;

export interface ProjectMenuModelOptions {
	pinned: boolean;
	archivedCount: number;
	canCrew: boolean;
	hasPath: boolean;
	onNewSession?: () => void;
	onOpenLeadChat?: () => void;
	onOpenBoard?: () => void;
	onOpenMap?: () => void;
	onOpenStudio?: () => void;
	onOpenCrew?: () => void;
	onOpenArchive?: () => void;
	onCopyPath?: () => void;
	onTogglePin?: () => void;
	onOpenSettings?: () => void;
	onRemoveProject?: () => void;
}

export function buildProjectMenuModel(options: ProjectMenuModelOptions): ShellMenuItem[] {
	const localOnlyReason: MessageKey | undefined = options.canCrew ? undefined : "shell.menu.project.localOnly";
	return [
		{
			kind: "item",
			id: "project-new-session",
			labelKey: "shell.menu.project.newSession",
			icon: "plus",
			accelerator: "n",
			enabled: Boolean(options.onNewSession),
			action: options.onNewSession,
		},
		{
			kind: "item",
			id: "project-open-lead",
			labelKey: "shell.menu.project.openLeadChat",
			icon: "message-square",
			accelerator: "o",
			enabled: Boolean(options.onOpenLeadChat),
			action: options.onOpenLeadChat,
		},
		{
			kind: "item",
			id: "project-board",
			labelKey: "shell.menu.project.board",
			icon: "square-kanban",
			accelerator: "b",
			enabled: Boolean(options.onOpenBoard),
			action: options.onOpenBoard,
		},
		{
			kind: "item",
			id: "project-map",
			labelKey: "shell.menu.project.map",
			icon: "map",
			accelerator: "m",
			enabled: options.canCrew && Boolean(options.onOpenMap),
			disabledReasonKey: localOnlyReason,
			action: options.canCrew ? options.onOpenMap : undefined,
		},
		{
			kind: "item",
			id: "project-studio",
			labelKey: "shell.menu.project.studio",
			icon: "building",
			accelerator: "s",
			enabled: options.canCrew && Boolean(options.onOpenStudio),
			disabledReasonKey: localOnlyReason,
			action: options.canCrew ? options.onOpenStudio : undefined,
		},
		{
			kind: "item",
			id: "project-crew",
			labelKey: "shell.menu.project.crew",
			icon: "users",
			accelerator: "r",
			enabled: options.canCrew && Boolean(options.onOpenCrew),
			disabledReasonKey: localOnlyReason,
			action: options.canCrew ? options.onOpenCrew : undefined,
		},
		{
			kind: "item",
			id: "project-archive",
			labelKey: "shell.menu.project.archive",
			icon: "archive",
			count: options.archivedCount > 0 ? options.archivedCount : undefined,
			enabled: Boolean(options.onOpenArchive),
			action: options.onOpenArchive,
		},
		{ kind: "separator", id: "project-nav-sep" },
		{
			kind: "item",
			id: "project-copy-path",
			labelKey: "shell.menu.project.copyPath",
			icon: "copy",
			enabled: options.hasPath && Boolean(options.onCopyPath),
			action: options.hasPath ? options.onCopyPath : undefined,
		},
		{
			kind: "item",
			id: "project-pin",
			labelKey: options.pinned ? "shell.menu.project.unpin" : "shell.menu.project.pinToTop",
			icon: options.pinned ? "pin-off" : "pin",
			enabled: Boolean(options.onTogglePin),
			action: options.onTogglePin,
		},
		{
			kind: "item",
			id: "project-settings",
			labelKey: "shell.menu.project.settings",
			icon: "sliders",
			accelerator: ",",
			enabled: Boolean(options.onOpenSettings),
			action: options.onOpenSettings,
		},
		{ kind: "separator", id: "project-danger-sep" },
		{
			kind: "item",
			id: "project-remove",
			labelKey: "shell.menu.project.remove",
			icon: "trash",
			destructive: true,
			enabled: Boolean(options.onRemoveProject),
			action: options.onRemoveProject,
		},
	];
}

/** The "Open in" row, whose submenu the menu component fills in. */
export const OPEN_IN_ID = "session-open-in";

export interface SessionMenuModelOptions {
	isCurrentSession?: boolean;
	isPinned: boolean;
	prNumber?: number;
	canRename: boolean;
	canPin: boolean;
	canFork: boolean;
	forkDisabledReason?: string;
	hasOpenIn: boolean;
	openInPending?: boolean;
	hasPullRequest: boolean;
	hasBranch: boolean;
	hasLink: boolean;
	hasPath: boolean;
	canArchive: boolean;
	onOpen?: () => void;
	onRename?: () => void;
	onTogglePin?: () => void;
	onFork?: () => void;
	onOpenPullRequest?: () => void;
	onCopyBranchName?: () => void;
	onCopyLink?: () => void;
	onCopyPath?: () => void;
	onArchive?: () => void;
}

export function buildSessionMenuModel(options: SessionMenuModelOptions): ShellMenuItem[] {
	const canOpen = !options.isCurrentSession && Boolean(options.onOpen);
	const canOpenPr = options.hasPullRequest && Boolean(options.onOpenPullRequest);
	return [
		{
			kind: "item",
			id: "session-open",
			labelKey: "shell.menu.session.open",
			icon: "open-external",
			hint: canOpen ? "↵" : undefined,
			enabled: canOpen,
			disabledReasonKey: options.isCurrentSession ? "shell.menu.session.alreadyOpen" : undefined,
			action: canOpen ? options.onOpen : undefined,
		},
		{
			kind: "item",
			id: "session-rename",
			labelKey: "shell.menu.session.rename",
			icon: "pencil",
			enabled: options.canRename && Boolean(options.onRename),
			action: options.canRename ? options.onRename : undefined,
		},
		{
			kind: "item",
			id: "session-pin",
			labelKey: options.isPinned ? "shell.menu.session.unpin" : "shell.menu.session.pin",
			icon: options.isPinned ? "pin-off" : "pin",
			enabled: options.canPin && Boolean(options.onTogglePin),
			action: options.canPin ? options.onTogglePin : undefined,
		},
		{
			kind: "item",
			id: "session-fork",
			labelKey: "shell.menu.session.fork",
			icon: "git-fork",
			enabled: options.canFork && Boolean(options.onFork),
			disabledReason: options.canFork ? undefined : options.forkDisabledReason,
			action: options.canFork ? options.onFork : undefined,
		},
		{
			kind: "submenu",
			id: OPEN_IN_ID,
			labelKey: "shell.menu.session.openIn",
			icon: "code",
			enabled: options.hasOpenIn && !options.openInPending,
			disabledReasonKey: options.openInPending ? "shell.menu.session.preparingSession" : undefined,
		},
		{
			kind: "item",
			id: "session-open-pr",
			labelKey: "shell.menu.session.openPullRequest",
			icon: "git-pull-request",
			hint: canOpenPr && options.prNumber !== undefined ? `#${options.prNumber}` : undefined,
			enabled: canOpenPr,
			disabledReasonKey: options.hasPullRequest ? undefined : "shell.menu.session.noPullRequest",
			action: canOpenPr ? options.onOpenPullRequest : undefined,
		},
		{ kind: "separator", id: "session-copy-sep" },
		{
			kind: "item",
			id: "session-copy-branch",
			labelKey: "shell.menu.session.copyBranchName",
			icon: "git-branch",
			enabled: options.hasBranch && Boolean(options.onCopyBranchName),
			action: options.hasBranch ? options.onCopyBranchName : undefined,
		},
		{
			kind: "item",
			id: "session-copy-link",
			labelKey: "shell.menu.session.copyLink",
			icon: "link",
			enabled: options.hasLink && Boolean(options.onCopyLink),
			action: options.hasLink ? options.onCopyLink : undefined,
		},
		{
			kind: "item",
			id: "session-copy-path",
			labelKey: "shell.menu.session.copyPath",
			icon: "copy",
			shortcutId: "copy-session-path",
			enabled: options.hasPath && Boolean(options.onCopyPath),
			action: options.hasPath ? options.onCopyPath : undefined,
		},
		{ kind: "separator", id: "session-archive-sep" },
		{
			kind: "item",
			id: "session-archive",
			labelKey: "shell.menu.session.archive",
			icon: "archive",
			shortcutId: "archive-session",
			enabled: options.canArchive && Boolean(options.onArchive),
			action: options.canArchive ? options.onArchive : undefined,
		},
	];
}

export interface CrewSessionMenuModelOptions {
	isCurrentCrewSession?: boolean;
	isFinished: boolean;
	/** Set where the menu can open the crew's checkout in an editor. */
	openIn?: { available: boolean; pending: boolean };
	onOpenSession?: () => void;
	onOpenCrewTab?: () => void;
	onRename?: () => void;
	onArchive?: () => void;
}

export function buildCrewSessionMenuModel(options: CrewSessionMenuModelOptions): ShellMenuItem[] {
	const canOpen = !options.isCurrentCrewSession && Boolean(options.onOpenSession);
	const items: ShellMenuItem[] = [
		{
			kind: "item",
			id: "crew-open-session",
			labelKey: "shell.menu.crew.openSession",
			icon: "messages-square",
			hint: canOpen ? "↵" : undefined,
			enabled: canOpen,
			disabledReasonKey: options.isCurrentCrewSession ? "shell.menu.crew.alreadyOpen" : undefined,
			action: canOpen ? options.onOpenSession : undefined,
		},
		{
			kind: "item",
			id: "crew-open-tab",
			labelKey: "shell.menu.crew.crewTab",
			icon: "users",
			enabled: Boolean(options.onOpenCrewTab),
			action: options.onOpenCrewTab,
		},
		...(options.openIn
			? [
					{
						kind: "submenu" as const,
						id: OPEN_IN_ID,
						labelKey: "shell.menu.session.openIn" as const,
						icon: "code" as const,
						enabled: options.openIn.available,
						disabledReasonKey: options.openIn.pending ? ("shell.menu.session.preparingSession" as const) : undefined,
					},
				]
			: []),
		{
			kind: "item",
			id: "crew-rename",
			labelKey: "shell.menu.crew.rename",
			icon: "pencil",
			enabled: Boolean(options.onRename),
			action: options.onRename,
		},
	];
	if (options.isFinished) {
		items.push(
			{ kind: "separator", id: "crew-archive-sep" },
			{
				kind: "item",
				id: "crew-archive",
				labelKey: "shell.menu.crew.archive",
				icon: "archive",
				enabled: Boolean(options.onArchive),
				action: options.onArchive,
			},
		);
	}
	return items;
}

export interface CrewMemoryNoteMenuModelOptions {
	pinned: boolean;
	archived: boolean;
	onTogglePin?: () => void;
	onEdit?: () => void;
	onToggleArchive?: () => void;
	onDelete?: () => void;
}

export function buildCrewMemoryNoteMenuModel(options: CrewMemoryNoteMenuModelOptions): ShellMenuItem[] {
	return [
		{
			kind: "item",
			id: "crew-note-pin",
			labelKey: options.pinned ? "shell.unpin" : "shell.pin",
			icon: options.pinned ? "pin-off" : "pin",
			enabled: Boolean(options.onTogglePin),
			action: options.onTogglePin,
		},
		{
			kind: "item",
			id: "crew-note-edit",
			labelKey: "crew.settings.edit",
			icon: "pencil",
			enabled: Boolean(options.onEdit),
			action: options.onEdit,
		},
		{
			kind: "item",
			id: "crew-note-archive",
			labelKey: options.archived ? "crew.manage.unarchive" : "shell.archive",
			icon: "archive",
			enabled: Boolean(options.onToggleArchive),
			action: options.onToggleArchive,
		},
		{ kind: "separator", id: "crew-note-delete-sep" },
		{
			kind: "item",
			id: "crew-note-delete",
			labelKey: "common.delete",
			icon: "trash",
			destructive: true,
			enabled: Boolean(options.onDelete),
			action: options.onDelete,
		},
	];
}

export function flattenMenuActions(items: readonly ShellMenuItem[]): ShellMenuActionItem[] {
	return items.filter(
		(item): item is ShellMenuActionItem => item.kind === "item" && item.enabled && typeof item.action === "function",
	);
}
