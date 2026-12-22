// Fork addition (Crew). Header for a crew member's own chat session: shows the
// member's 20px face, name, live state + job title ("Editing · <job title>"),
// and an "Open the room" chip with the job's faces. Matches polish-member.html.
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode, Ref } from "react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pause, SpinningIcon } from "@/components/app-icons";
import { useSeatSession } from "../../hooks/useCrew";
import { membersById } from "../../lib/crew/crew-jobs";
import { whenCrew } from "../../lib/crew/crew-scope";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { NotificationCenter } from "../NotificationCenter";
import { dragStyle, noDragStyle } from "../PageTopbar";
import { ShellIcons } from "../shell/shell-icons";
import { CrewFace } from "./CrewFace";
import { deriveMemberSidebarState } from "./CrewJobRows";
import { useCrewSessionInfo } from "./CrewSessionTab";
import "./crew.css";

type MemberHeaderState = ReturnType<typeof deriveMemberSidebarState>;

export interface CrewMemberHeaderOptions {
	actions?: ReactNode;
	clearanceRef?: Ref<HTMLDivElement>;
	clearanceClassName?: string;
	className?: string;
	fullscreen?: boolean;
}

export function CrewMemberHeader({
	job,
	member,
	members,
	state,
	actions,
	clearanceRef,
	clearanceClassName,
	className,
	fullscreen = false,
}: {
	job: CrewJob;
	member: CrewMember;
	members: readonly CrewMember[];
	state: MemberHeaderState;
} & CrewMemberHeaderOptions) {
	const { t } = useTranslation();
	const navigate = useNavigate();

	const byId = membersById(members);

	const roomFaces = useMemo(() => {
		const primary = job.seats.filter((s) => !s.standby);
		const source = primary.length > 0 ? primary : job.seats;
		return source.slice(0, 2).map((s) => ({
			key: s.memberId,
			member: byId.get(s.memberId) ?? { look: member.look, name: s.memberId },
		}));
	}, [byId, job.seats, member.look]);

	const stateText = {
		editing: t("crew.sidebar.editing"),
		input: t("crew.state.waiting"),
		working: job.pausedAt ? t("crew.state.stillRunning") : t("crew.state.working"),
		paused: t("crew.state.paused"),
		failed: t("crew.state.failed"),
		done: t("crew.state.done"),
		next: t("crew.sidebar.next"),
		standby: "",
		idle: "",
	}[state];

	const openRoom = () => {
		void navigate({
			to: "/projects/$projectId/crew",
			params: { projectId: job.projectId },
			search: { job: job.id },
		});
	};

	return (
		<header
			data-crew-member-header={member.id}
			data-crew-member-header-state={state}
			data-telemetry-surface="topbar"
			style={dragStyle}
			className={cn(
				"flex h-[48px] w-full shrink-0 items-center border-b border-border bg-background px-4",
				className,
			)}
		>
			<div
				ref={clearanceRef}
				className={cn("flex min-w-0 flex-1 items-center gap-[10px]", clearanceClassName)}
			>
				<span data-crew-member-header-face="" className="inline-flex shrink-0">
					<CrewFace member={member} size="sm" />
				</span>
				<span className="shrink-0 text-sm font-semibold leading-none text-foreground">
					{member.name}
				</span>
				<span className="flex min-w-0 items-center gap-[6px] truncate text-control font-[450] leading-none text-muted-foreground">
					{state === "editing" ? (
						<ShellIcons.Pencil size={12} aria-hidden="true" className="shrink-0 text-[var(--color-status-in-review)]" />
					) : state === "input" ? (
						<span aria-hidden="true" className="shrink-0 text-control font-bold leading-none text-[var(--color-status-in-review)]">?</span>
					) : state === "working" ? (
						<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-icon-xs shrink-0 animate-spin text-[var(--color-status-working)] motion-reduce:animate-none" />
					) : state === "done" ? (
						<ShellIcons.Check size={12} aria-hidden="true" className="shrink-0 text-muted-foreground" />
					) : state === "paused" ? (
						<Pause aria-hidden="true" className="size-icon-xs shrink-0 text-muted-foreground" />
					) : state === "failed" ? (
						<span aria-hidden="true" className="shrink-0 text-control font-bold leading-none text-destructive">!</span>
					) : null}
					<span className="truncate">{stateText ? `${stateText} · ${job.title}` : job.title}</span>
				</span>
			</div>

			<div className="session-topbar-actions ml-auto flex shrink-0 items-center gap-2" style={noDragStyle}>
				<button
					type="button"
					onClick={openRoom}
					data-crew-open-room-chip=""
					className="inline-flex h-[24px] items-center gap-[6px] rounded-sm bg-[var(--crew-crumb-bg)] pl-[4px] pr-[8px] text-xs font-medium leading-none text-muted-foreground transition-colors hover:text-foreground"
				>
					{roomFaces.length > 0 ? (
						<span className="crew-job-faces [&>span]:shadow-[0_0_0_1.5px_var(--crew-crumb-bg)]" aria-hidden="true">
							{roomFaces.map(({ key, member: face }) => (
								<span key={key}>
									<CrewFace member={face} size="xs" />
								</span>
							))}
						</span>
					) : null}
					<span>{shellEnabled() ? t("shell.menu.crew.openSession") : t("crew.sidebar.openRoom", "Open the room")}</span>
				</button>
				{actions}
				{fullscreen ? <NotificationCenter style={noDragStyle} /> : null}
			</div>
		</header>
	);
}

function useCrewMemberHeaderLive(
	session: WorkspaceSession | undefined,
	options?: CrewMemberHeaderOptions,
): ReactNode | null {
	const info = useCrewSessionInfo(session?.id);
	const liveSession = useSeatSession(info?.seat, info?.projectId);
	if (!info) return null;
	const state = deriveMemberSidebarState(info.job, info.seat, liveSession ?? session);
	return (
		<CrewMemberHeader
			job={info.job}
			member={info.member}
			members={info.members}
			state={state}
			{...options}
		/>
	);
}

/** Crew member chat header, or null for ordinary non-crew sessions or when crew is off. */
export const useCrewMemberHeader: typeof useCrewMemberHeaderLive = whenCrew(useCrewMemberHeaderLive, () => null);
