import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useRestoreSession } from "../../../hooks/useRestoreSession";
import { MAX_SESSION_DISPLAY_NAME_LEN } from "../../../hooks/useSessionRename";
import { clearTerminateSessionState, useTerminateSession } from "../../../hooks/useTerminateSession";
import { commitSessionRename } from "../../../lib/commit-session-rename";
import { formatTimeTerse } from "../../../lib/format-time";
import { buildSessionMenuModel, OPEN_IN_ID } from "../../../lib/shell/menus";
import { sessionTimestamp } from "../../../lib/shell/needs-you";
import { useUiStore } from "../../../stores/ui-store";
import { primaryPR, type WorkspaceSession } from "../../../types/workspace";
import { ConfirmDialog } from "../../ConfirmDialog";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { SessionArchiveDialog, type SessionArchiveChoice } from "../../SessionArchiveDialog";
import { useSessionMenuEntries } from "../../SessionContextMenuItems";
import { Input } from "../../ui/input";
import { ForkSessionStatusGlyph } from "../command-bar-icons";
import { ShellMenuHeader, ShellMenuScope, toMenuEntries, type SubmenuOverride } from "./ShellMenuEntries";

const ARCHIVE_UNDO_DURATION_MS = 8_000;

export interface ForkSessionMenuOptions {
	isCurrentSession?: boolean;
	onOpen?: () => void;
	onRename?: () => void;
	onArchive?: () => void;
}

function findEntry(entries: readonly MenuEntry[], id: string): MenuEntry | undefined {
	return entries.find((entry) => entry.id === id);
}

/** The editors and apps a session's checkout opens in, from upstream's own menu entries. */
export function openInMenu(entries: readonly MenuEntry[]): {
	available: boolean;
	pending: boolean;
	overrides: Record<string, SubmenuOverride | undefined>;
} {
	const entry = findEntry(entries, "open-in");
	const submenu = entry?.kind === "submenu" && entry.items.length > 0 ? entry : undefined;
	return {
		available: Boolean(submenu),
		pending: Boolean(findEntry(entries, "open-in-pending")),
		overrides: submenu ? { [OPEN_IN_ID]: { icon: submenu.icon, items: submenu.items, onOpenChange: submenu.onOpenChange } } : {},
	};
}

export function useForkSessionMenuEntries(
	session: WorkspaceSession | undefined,
	{ isCurrentSession = false, onOpen, onRename, onArchive }: ForkSessionMenuOptions = {},
): MenuEntry[] {
	const { t } = useTranslation();
	const upstream = useSessionMenuEntries(session, { onArchive, onRename });
	if (!session) return [];

	const renameEntry = findEntry(upstream, "session-rename");
	const pinEntry = findEntry(upstream, "session-pin");
	const forkEntry = findEntry(upstream, "session-fork");
	const openIn = openInMenu(upstream);
	const openPrEntry = findEntry(upstream, "session-open-pr");
	const copyBranchEntry = findEntry(upstream, "session-copy-branch");
	const copyLinkEntry = findEntry(upstream, "session-copy-link");
	const copyPathEntry = findEntry(upstream, "copy-workspace-path");
	const archiveEntry = findEntry(upstream, "session-archive");

	const pr = primaryPR(session);
	const canRename = renameEntry?.kind === "item" && !renameEntry.disabled && Boolean(renameEntry.onSelect);
	const canPin = pinEntry?.kind === "item" && !pinEntry.disabled && Boolean(pinEntry.onSelect);
	const canFork = forkEntry?.kind === "item" && !forkEntry.disabled && Boolean(forkEntry.onSelect);
	const forkDisabledReason = forkEntry?.kind === "item" && forkEntry.disabled ? forkEntry.title : undefined;
	const hasPullRequest = openPrEntry?.kind === "item" && !openPrEntry.disabled && Boolean(openPrEntry.onSelect);
	const hasBranch = copyBranchEntry?.kind === "item" && !copyBranchEntry.disabled && Boolean(copyBranchEntry.onSelect);
	const hasLink = copyLinkEntry?.kind === "item" && !copyLinkEntry.disabled && Boolean(copyLinkEntry.onSelect);
	const hasPath = copyPathEntry?.kind === "item" && !copyPathEntry.disabled && Boolean(copyPathEntry.onSelect);
	const canArchive = archiveEntry?.kind === "item" && !archiveEntry.disabled && Boolean(archiveEntry.onSelect) && session.isTerminated !== true && !session.cloud?.shared;

	const model = buildSessionMenuModel({
		isCurrentSession,
		isPinned: Boolean(session.isPinned),
		prNumber: pr?.number,
		canRename,
		canPin,
		canFork,
		forkDisabledReason,
		hasOpenIn: openIn.available,
		openInPending: openIn.pending,
		hasPullRequest,
		hasBranch,
		hasLink,
		hasPath,
		canArchive,
		onOpen,
		onRename: renameEntry?.kind === "item" ? renameEntry.onSelect : undefined,
		onTogglePin: pinEntry?.kind === "item" ? pinEntry.onSelect : undefined,
		onFork: forkEntry?.kind === "item" ? forkEntry.onSelect : undefined,
		onOpenPullRequest: openPrEntry?.kind === "item" ? openPrEntry.onSelect : undefined,
		onCopyBranchName: copyBranchEntry?.kind === "item" ? copyBranchEntry.onSelect : undefined,
		onCopyLink: copyLinkEntry?.kind === "item" ? copyLinkEntry.onSelect : undefined,
		onCopyPath: copyPathEntry?.kind === "item" ? copyPathEntry.onSelect : undefined,
		onArchive: archiveEntry?.kind === "item" ? archiveEntry.onSelect : undefined,
	});

	return toMenuEntries(model, t, openIn.overrides);
}

export function ForkSessionMenuItems({
	session,
	...options
}: ForkSessionMenuOptions & { session: WorkspaceSession }) {
	const entries = useForkSessionMenuEntries(session, options);
	const ts = sessionTimestamp(session);
	const age = ts ? formatTimeTerse(ts) : undefined;
	return (
		<ShellMenuScope>
			<ShellMenuHeader
				icon={<ForkSessionStatusGlyph session={session} />}
				title={session.title || session.id}
				meta={age}
			/>
			<MenuEntries entries={entries} />
		</ShellMenuScope>
	);
}

export function useConfirmedSessionArchive() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const terminateSession = useTerminateSession();
	const restoreSession = useRestoreSession();
	const showGlobalToast = useUiStore((state) => state.showGlobalToast);
	const [pendingSession, setPendingSession] = useState<WorkspaceSession | null>(null);

	const requestArchive = useCallback(
		(session: WorkspaceSession) => {
			if (session.isTerminated === true || session.cloud?.shared) return;
			clearTerminateSessionState(queryClient, session.id, session.hostId);
			setPendingSession(session);
		},
		[queryClient],
	);

	const cancelArchive = useCallback(() => {
		setPendingSession(null);
	}, []);

	const confirmArchive = useCallback(
		({ deleteArtifacts }: SessionArchiveChoice) => {
			const target = pendingSession;
			setPendingSession(null);
			if (!target) return;
			terminateSession.mutate(
				{ ...target, deleteArtifacts },
				{
					onSuccess: () => {
						const title = target.title || target.id;
						showGlobalToast(t("shell.menu.session.archivedToast", { title }), undefined, {
							durationMs: ARCHIVE_UNDO_DURATION_MS,
							dismissible: true,
							action: {
								label: t("shell.menu.session.undo"),
								run: () => {
									void restoreSession(target.id, target.hostId).then((result) => {
										if (result.status !== "success") {
											showGlobalToast(t("shell.menu.session.undoFailed", { title }), result.message, "error");
										}
									});
								},
							},
						});
					},
				},
			);
		},
		[pendingSession, restoreSession, showGlobalToast, t, terminateSession],
	);

	return { pendingSession, requestArchive, cancelArchive, confirmArchive };
}

export function SessionArchiveConfirmHost({
	session,
	onCancel,
	onConfirm,
}: {
	session: WorkspaceSession | null;
	onCancel: () => void;
	onConfirm: (choice: SessionArchiveChoice) => void;
}) {
	return (
		<SessionArchiveDialog
			open={session !== null}
			onOpenChange={(open) => {
				if (!open) onCancel();
			}}
			onConfirm={onConfirm}
			session={session ?? undefined}
		/>
	);
}

export function ForkSessionRenameDialog(props: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	session: WorkspaceSession;
}) {
	const [mounted, setMounted] = useState(props.open);
	if (props.open && !mounted) setMounted(true);
	if (!mounted) return null;
	return <ForkSessionRenameDialogModal {...props} />;
}

function ForkSessionRenameDialogModal({
	open,
	onOpenChange,
	session,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	session: WorkspaceSession;
}) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const inputRef = useRef<HTMLInputElement>(null);
	const [draft, setDraft] = useState(session.title);
	const [wasOpen, setWasOpen] = useState(open);

	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) setDraft(session.title);
	}

	useEffect(() => {
		if (!open) return;
		const frame = requestAnimationFrame(() => inputRef.current?.select());
		return () => cancelAnimationFrame(frame);
	}, [open]);

	const name = draft.trim();
	const save = () => {
		onOpenChange(false);
		void commitSessionRename(queryClient, session, name);
	};

	return (
		<ConfirmDialog
			confirmDisabled={!name}
			confirmLabel={t("shell.menu.session.rename")}
			description={null}
			initialFocusRef={inputRef}
			onConfirm={save}
			onOpenChange={onOpenChange}
			open={open}
			title={t("shell.renameSession", { title: session.title })}
		>
			<Input
				aria-label={t("shell.renameSession", { title: session.title })}
				maxLength={MAX_SESSION_DISPLAY_NAME_LEN}
				onChange={(event) => setDraft(event.target.value)}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.nativeEvent.isComposing || !name) return;
					event.preventDefault();
					save();
				}}
				ref={inputRef}
				value={draft}
			/>
		</ConfirmDialog>
	);
}
