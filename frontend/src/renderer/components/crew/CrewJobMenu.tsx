// Fork addition (Crew). Context menu, hover menu, and inline rename editor
// for a crew session row in the sidebar.
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isOpenJob } from "../../lib/crew/crew-jobs";
import { formatTimeTerse } from "../../lib/format-time";
import { isCrewSeatWaitingForInput } from "../../lib/shell/needs-you";
import type { CrewJob } from "../../types/crew";
import { CrewSessionMenuItems, SHELL_MENU_WIDTH_CLASS, ShellDropdownMenuScope, type CrewSessionMenuHeaderInfo } from "../shell/menus";
import { ShellIcons } from "../shell/shell-icons";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuTrigger,
} from "../ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";

const MAX_JOB_TITLE_LEN = 80;

export interface CrewJobMenuActions {
	openRoom: () => void;
	openCrewPage: () => void;
	startRename: () => void;
	archive: () => void;
}

function crewJobMenuHeader(job: CrewJob): CrewSessionMenuHeaderInfo {
	const ts = job.updatedAt || job.createdAt;
	const open = isOpenJob(job);
	return {
		title: job.title,
		age: ts ? formatTimeTerse(ts) : undefined,
		needsYou: open && (job.phase === "awaiting_approval" || job.seats.some((seat) => isCrewSeatWaitingForInput(job, seat))),
		working: open && (job.phase === "planning" || job.phase === "running" || job.seats.some((seat) => seat.state === "working")),
	};
}

export function CrewJobContextMenu({
	job,
	isCurrentCrewSession = false,
	actions,
	children,
}: {
	job: CrewJob;
	isCurrentCrewSession?: boolean;
	actions: CrewJobMenuActions;
	children: ReactNode;
}) {
	const isFinished = !isOpenJob(job);
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
			<ContextMenuContent className={SHELL_MENU_WIDTH_CLASS} data-crew-job-menu={job.id}>
				<CrewSessionMenuItems
					header={crewJobMenuHeader(job)}
					isCurrentCrewSession={isCurrentCrewSession}
					isFinished={isFinished}
					onOpenSession={actions.openRoom}
					onOpenCrewTab={actions.openCrewPage}
					onRename={actions.startRename}
					onArchive={actions.archive}
				/>
			</ContextMenuContent>
		</ContextMenu>
	);
}

export function CrewJobHoverMenu({
	job,
	isCurrentCrewSession = false,
	actions,
}: {
	job: CrewJob;
	isCurrentCrewSession?: boolean;
	actions: CrewJobMenuActions;
}) {
	const { t } = useTranslation();
	const isFinished = !isOpenJob(job);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					aria-label={t("crew.sidebar.jobActions", { title: job.title, defaultValue: "Actions for {{title}}" })}
					data-crew-job-menu-trigger={job.id}
					onClick={(e) => e.stopPropagation()}
					className="grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					<ShellIcons.EllipsisVertical size={13} aria-hidden="true" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" side="right" className={SHELL_MENU_WIDTH_CLASS} data-crew-job-menu={job.id}>
				<ShellDropdownMenuScope>
					<CrewSessionMenuItems
						header={crewJobMenuHeader(job)}
						isCurrentCrewSession={isCurrentCrewSession}
						isFinished={isFinished}
						onOpenSession={actions.openRoom}
						onOpenCrewTab={actions.openCrewPage}
						onRename={actions.startRename}
						onArchive={actions.archive}
					/>
				</ShellDropdownMenuScope>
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
			className="h-[22px] min-w-0 flex-1 rounded-sm bg-[var(--color-bg-primary)] px-1.5 text-control font-medium text-foreground ring-1 ring-ring outline-none"
		/>
	);
}
