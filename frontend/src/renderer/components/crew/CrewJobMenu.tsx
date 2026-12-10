// Fork addition (Crew). Context menu, hover ⋮ menu, and inline rename editor
// for a crew job row in the sidebar. Matches polish-naming.html's menu layout.
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isOpenJob } from "../../lib/crew/crew-jobs";
import type { CrewJob } from "../../types/crew";
import { ShellIcons } from "../shell/shell-icons";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "../ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";

const MAX_JOB_TITLE_LEN = 80;

export interface CrewJobMenuActions {
	openRoom: () => void;
	openCrewPage: () => void;
	startRename: () => void;
	archive: () => void;
}

export function CrewJobContextMenu({
	job,
	actions,
	children,
}: {
	job: CrewJob;
	actions: CrewJobMenuActions;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const canArchive = !isOpenJob(job);
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
			<ContextMenuContent className="w-[228px]" data-crew-job-menu={job.id}>
				<ContextMenuItem onSelect={actions.openRoom} className="flex items-center gap-2.5">
					<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.MessagesSquare size={14} /></span>
					<span className="flex-1">{t("crew.sidebar.openRoom", "Open the room")}</span>
				</ContextMenuItem>
				<ContextMenuItem onSelect={actions.openCrewPage} className="flex items-center gap-2.5">
					<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.Users size={14} /></span>
					<span className="flex-1">{t("crew.manage.openCrewPage", "Open crew page")}</span>
				</ContextMenuItem>
				<ContextMenuItem onSelect={actions.startRename} className="flex items-center gap-2.5">
					<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.Pencil size={14} /></span>
					<span className="flex-1">{t("crew.sidebar.rename", "Rename")}</span>
				</ContextMenuItem>
				{canArchive ? (
					<>
						<ContextMenuSeparator />
						<ContextMenuItem onSelect={actions.archive} className="flex items-center gap-2.5">
							<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.Archive size={14} /></span>
							<span className="flex-1">{t("crew.sidebar.archive", "Archive")}</span>
						</ContextMenuItem>
					</>
				) : null}
			</ContextMenuContent>
		</ContextMenu>
	);
}

export function CrewJobHoverMenu({
	job,
	actions,
}: {
	job: CrewJob;
	actions: CrewJobMenuActions;
}) {
	const { t } = useTranslation();
	const canArchive = !isOpenJob(job);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					aria-label={t("crew.sidebar.jobActions", { title: job.title, defaultValue: "Actions for {{title}}" })}
					data-crew-job-menu-trigger={job.id}
					onClick={(e) => e.stopPropagation()}
					className="grid size-5 place-items-center rounded-[5px] text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					<ShellIcons.EllipsisVertical size={13} aria-hidden="true" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" side="right" className="w-[228px]" data-crew-job-menu={job.id}>
				<DropdownMenuItem onSelect={actions.openRoom} className="flex items-center gap-2.5">
					<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.MessagesSquare size={14} /></span>
					<span className="flex-1">{t("crew.sidebar.openRoom", "Open the room")}</span>
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={actions.openCrewPage} className="flex items-center gap-2.5">
					<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.Users size={14} /></span>
					<span className="flex-1">{t("crew.manage.openCrewPage", "Open crew page")}</span>
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={actions.startRename} className="flex items-center gap-2.5">
					<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.Pencil size={14} /></span>
					<span className="flex-1">{t("crew.sidebar.rename", "Rename")}</span>
				</DropdownMenuItem>
				{canArchive ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={actions.archive} className="flex items-center gap-2.5">
							<span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true"><ShellIcons.Archive size={14} /></span>
							<span className="flex-1">{t("crew.sidebar.archive", "Archive")}</span>
						</DropdownMenuItem>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function CrewJobRenameInput({
	title,
	draft,
	onDraftChange,
	onCommit,
	onCancel,
}: {
	title: string;
	draft: string;
	onDraftChange: (value: string) => void;
	onCommit: () => void;
	onCancel: () => void;
}) {
	const { t } = useTranslation();
	const inputRef = useRef<HTMLInputElement>(null);
	const cancelledRef = useRef(false);

	useEffect(() => {
		const el = inputRef.current;
		if (!el) return;
		el.focus();
		el.select();
	}, []);

	return (
		<input
			ref={inputRef}
			type="text"
			aria-label={t("crew.sidebar.renameJob", { title, defaultValue: "Rename {{title}}" })}
			maxLength={MAX_JOB_TITLE_LEN}
			value={draft}
			data-crew-job-rename-input=""
			onClick={(e) => e.stopPropagation()}
			onChange={(e) => onDraftChange(e.target.value)}
			onBlur={() => {
				if (cancelledRef.current) return;
				onCommit();
			}}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					e.stopPropagation();
					onCommit();
				} else if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					cancelledRef.current = true;
					onCancel();
				}
			}}
			className="h-[22px] min-w-0 flex-1 rounded-[5px] bg-[var(--color-bg-primary)] px-1.5 text-[12.5px] font-medium text-foreground ring-1 ring-ring outline-none"
		/>
	);
}
