// Fork addition (Crew). Studio: a project's crew floor over the whole window,
// in the main window or in a window of its own. Its bar switches project, opens
// the room, pops out (or keeps the window on top) and exits (or docks back);
// its footer shows the room's newest line and posts to it, or starts a job when
// none is open. The floor's scene is an illustration, an exception to DESIGN.md
// as the crew's faces are; this chrome uses the app's own tokens and components.
import { type CSSProperties, type FormEvent, lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, LogOut, MessageSquare, Minimize2, Pin, Plus, Send, SquareArrowOutUpRight } from "@/components/app-icons";
import { useCrewJobs, useCrewMembers, useCrewRoom, usePostToCrewRoom } from "../../hooks/useCrew";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { isOpenJob, jobToOpen } from "../../lib/crew/crew-jobs";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { formatTimeCompact } from "../../lib/format-time";
import { isMacPlatform } from "../../lib/platform";
import { buildFloor, type FloorModel, type FloorPerson } from "../../lib/studio/floor-model";
import { studioBridge, useStudioWindow } from "../../lib/studio/studio-window";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import { CrewFace, CrewFaceStack } from "../crew/CrewFace";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { ShortcutCaps } from "../ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { FLOOR_CSS_VARS } from "../../lib/studio/floor-colors";
import "./studio.css";

/** The floor itself, with Three.js: loaded only when Studio opens. */
const StudioFloor = lazy(() => import("./floor/StudioFloor"));

type StudioMode = "main" | "window";

/** The macOS traffic lights sit over the bar, as over a full-screen artifact (SessionArtifactsView). */
const MAC_HEADER_CLASS = "min-h-traffic-light-clearance pl-(--size-titlebar-cluster-left) [html[data-native-fullscreen]_&]:min-h-9 [html[data-native-fullscreen]_&]:pl-1";
// The bar drags the window on macOS, as the app's page top bars do (PageTopbar); its
// controls punch through (styles.css, .workspace-topbar-actions). The Studio window's
// page doesn't load the app's top bar module, so the two styles are repeated here.
const dragStyle = isMacPlatform() ? ({ WebkitAppRegion: "drag" } as CSSProperties) : undefined;
const noDragStyle = isMacPlatform() ? ({ WebkitAppRegion: "no-drag" } as CSSProperties) : undefined;

export interface StudioScreenProps {
	projectId: string;
	mode: StudioMode;
	/** In the main window: back to the board. */
	onExit?: () => void;
	/** The crew room, at a job when given; from the Studio window it opens in the main window. */
	onOpenRoom: (jobId?: string) => void;
	/** The start screen with Crew on. */
	onStartJob: () => void;
	onSwitchProject: (projectId: string) => void;
	/** Popover / selection escape hooks (wired internally as workspace panels arrive). */
	hasPopover?: boolean;
	onClosePopover?: () => void;
	hasSelection?: boolean;
	onClearSelection?: () => void;
}

export function StudioScreen({
	projectId,
	mode,
	onExit,
	onOpenRoom,
	onStartJob,
	onSwitchProject,
	hasPopover = false,
	onClosePopover,
	hasSelection = false,
	onClearSelection,
}: StudioScreenProps) {
	const { t } = useTranslation();
	const jobs = useCrewJobs(projectId).data ?? [];
	const members = useCrewMembers(projectId).data ?? [];
	const floor = useFloor(jobs, members);
	// The footer's line and Open the room follow the newest job, a shipped one too; only an open job takes posts.
	const job = jobToOpen(jobs);
	const openJob = job && isOpenJob(job) ? job : undefined;

	// Escape closes the popover first, then clears selection, then exits the main-window Studio.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || isTyping(event.target)) return;
			if (hasPopover && onClosePopover) {
				event.preventDefault();
				onClosePopover();
				return;
			}
			if (hasSelection && onClearSelection) {
				event.preventDefault();
				onClearSelection();
				return;
			}
			if (mode === "main" && onExit) {
				event.preventDefault();
				onExit();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [mode, onExit, hasPopover, onClosePopover, hasSelection, onClearSelection]);

	const screen = (
		<div
			className={mode === "main" ? "fixed inset-0 z-overlay flex flex-col bg-background outline-none" : "relative flex h-screen flex-col bg-background"}
			role={mode === "main" ? "dialog" : "main"}
			aria-modal={mode === "main" ? true : undefined}
			aria-label={t("studio.title")}
			data-testid="studio"
			data-studio-mode={mode}
			style={FLOOR_CSS_VARS}
		>
			{/* The floor lies under the bar and the footer, as the boards draw it: its frame is the whole window's. */}
			<Suspense fallback={null}>
				<StudioFloor floor={floor} jobs={jobs} members={members} onOpenRoom={onOpenRoom} />
			</Suspense>
			<header className={cn("studio-bar relative flex min-h-9 shrink-0 items-center gap-1 border-b border-border bg-background px-2", isMacPlatform() && MAC_HEADER_CLASS)} style={dragStyle}>
				<div className="pointer-events-none absolute inset-y-0 left-1/2 flex -translate-x-1/2 items-center">
					<ProjectSwitcher projectId={projectId} members={members} onSwitch={onSwitchProject} />
				</div>
				<div className="flex-1" />
				<div className="workspace-topbar-actions flex shrink-0 items-center gap-1">
					<IconAction label={t("studio.openRoom")} onClick={() => onOpenRoom(job?.id)}>
						<MessageSquare className="size-icon-md" aria-hidden="true" />
					</IconAction>
					{mode === "main" ? <MainWindowActions projectId={projectId} onExit={onExit} /> : <StudioWindowActions />}
				</div>
			</header>
			{/* Only a list for screen readers: clicks go through to the floor's plan card. */}
			<div className="pointer-events-none relative min-h-0 flex-1" data-testid="studio-floor">
				<FloorPeopleList floor={floor} jobs={jobs} members={members} />
			</div>
			<footer className="relative flex h-16 shrink-0 items-center gap-4 border-t border-border bg-background px-4">
				{job ? <RoomLine job={job} members={members} /> : <div className="flex-1" />}
				{openJob ? <RoomComposer key={openJob.id} job={openJob} /> : (
					<Button type="button" variant="primary" onClick={onStartJob}>
						<Plus className="size-icon-md" aria-hidden="true" />
						<span>{t("studio.startJob")}</span>
					</Button>
				)}
			</footer>
		</div>
	);
	// Over the main window it covers the whole window, sidebar included, as a full-screen artifact does.
	return mode === "main" ? createPortal(screen, document.body) : screen;
}

/** The floor for the jobs and crew, keeping each job's island from the floor before. */
function useFloor(jobs: readonly CrewJob[], members: readonly CrewMember[]): FloorModel {
	"use no memo";
	const previous = useRef<FloorModel | undefined>(undefined);
	return useMemo(() => {
		const next = buildFloor(jobs, members, previous.current);
		previous.current = next;
		return next;
	}, [jobs, members]);
}

function isTyping(target: EventTarget | null): boolean {
	return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

function IconAction({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button type="button" size="icon-sm" variant="quiet" aria-label={label} aria-pressed={pressed} onClick={onClick}>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent side="bottom">{label}</TooltipContent>
		</Tooltip>
	);
}

/** The main window's bar: Pop out (desktop app only), then Exit studio. Popping out leaves the board behind. */
function MainWindowActions({ projectId, onExit }: { projectId: string; onExit?: () => void }) {
	const { t } = useTranslation();
	const bridge = studioBridge();
	return (
		<>
			{bridge ? (
				<IconAction
					label={t("studio.popOut")}
					onClick={() => {
						void bridge.popOut(projectId).then(() => onExit?.(), () => undefined);
					}}
				>
					<SquareArrowOutUpRight className="size-icon-md" aria-hidden="true" />
				</IconAction>
			) : null}
			<span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
			<Button type="button" size="sm" variant="quiet" onClick={onExit}>
				<LogOut className="size-icon-md" aria-hidden="true" />
				<span>{t("studio.exit")}</span>
				<ShortcutCaps keys={["esc"]} />
			</Button>
		</>
	);
}

/** The Studio window's bar: Keep on top, then Dock back. */
function StudioWindowActions() {
	const { t } = useTranslation();
	const bridge = studioBridge();
	const { keepOnTop } = useStudioWindow();
	if (!bridge) return null;
	return (
		<>
			<IconAction label={t("studio.keepOnTop")} pressed={keepOnTop} onClick={() => void bridge.setKeepOnTop(!keepOnTop)}>
				<Pin className="size-icon-md" aria-hidden="true" />
			</IconAction>
			<span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
			<Button type="button" size="sm" variant="quiet" onClick={() => void bridge.dockBack()}>
				<Minimize2 className="size-icon-md" aria-hidden="true" />
				<span>{t("studio.dockBack")}</span>
			</Button>
		</>
	);
}

/** The project's crew and name, centred in the bar; a menu of the projects that can have a crew. */
function ProjectSwitcher({ projectId, members, onSwitch }: { projectId: string; members: readonly CrewMember[]; onSwitch: (projectId: string) => void }) {
	const { t } = useTranslation();
	const projects = (useWorkspaceQuery().data ?? []).filter(crewAvailable);
	const name = projects.find((project) => project.id === projectId)?.name ?? projectId;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" size="sm" variant="secondary" className="pointer-events-auto gap-2" style={noDragStyle} aria-label={t("studio.switchProject", { name })}>
					<CrewFaceStack members={members} />
					<span className="max-w-64 truncate font-semibold">{name}</span>
					<ChevronDown className="size-icon-sm text-muted-foreground" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="center">
				<DropdownMenuRadioGroup value={projectId} onValueChange={(id) => id !== projectId && onSwitch(id)}>
					{projects.map((project) => (
						<DropdownMenuRadioItem key={project.id} value={project.id}>{project.name}</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The newest line in the job's room: who, what, when. */
function RoomLine({ job, members }: { job: CrewJob; members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	const newest = useCrewRoom(job.id).data?.at(-1);
	if (!newest) return <div className="flex-1" />;
	const author = authorOf(newest, members);
	return (
		<p className="flex min-w-0 flex-1 items-center gap-2 text-sm" aria-live="polite" data-testid="studio-feed">
			{author.member ? <CrewFace member={author.member} size="sm" /> : null}
			{author.name ? <span className="shrink-0 font-semibold text-foreground">{author.name === "you" ? t("studio.you") : author.name}</span> : null}
			<span className="min-w-0 truncate text-muted-foreground">{newest.text.split("\n")[0]}</span>
			<span className="shrink-0 text-passive">{formatTimeCompact(newest.createdAt)}</span>
		</p>
	);
}

function authorOf(message: CrewRoomMessage, members: readonly CrewMember[]): { member?: CrewMember; name?: string } {
	if (message.author.kind === "user") return { name: "you" };
	if (message.author.kind !== "member") return {};
	const memberId = message.author.memberId;
	const member = members.find((item) => item.id === memberId);
	return member ? { member, name: member.name } : {};
}

/** Posts to the job's room; typed @names reach those members. */
function RoomComposer({ job }: { job: CrewJob }) {
	const { t } = useTranslation();
	const post = usePostToCrewRoom(job.id);
	const [text, setText] = useState("");
	const submit = (event: FormEvent) => {
		event.preventDefault();
		const body = text.trim();
		if (!body || post.isPending) return;
		post.mutate({ text: body }, { onSuccess: () => setText("") });
	};
	return (
		<form className="flex w-full max-w-130 items-center gap-2" onSubmit={submit}>
			<Input
				aria-label={t("crew.room.placeholder")}
				className="flex-1"
				onChange={(event) => setText(event.target.value)}
				placeholder={t("crew.room.placeholder")}
				value={text}
			/>
			<Button type="submit" size="icon-sm" variant="secondary" aria-label={t("studio.send")} disabled={!text.trim() || post.isPending}>
				<Send className="size-icon-md" aria-hidden="true" />
			</Button>
		</form>
	);
}

/** Who is where on the floor, for screen readers: the floor itself is a picture. */
function FloorPeopleList({ floor, jobs, members }: { floor: FloorModel; jobs: readonly CrewJob[]; members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	const titleOf = (jobId: string) => jobs.find((job) => job.id === jobId)?.title ?? "";
	const line = (person: FloorPerson) => {
		const name = members.find((member) => member.id === person.memberId)?.name ?? person.memberId;
		const state = person.state === "free" ? "" : person.state === "ready" ? t("studio.approved") : t(`crew.state.${person.state}`);
		switch (person.place.kind) {
			case "island":
				return t("studio.where.island", { name, state, job: titleOf(person.place.jobId) });
			case "room":
				return t("studio.where.room", { name, state, job: titleOf(person.place.jobId) });
			case "yourDesk":
				return t("studio.where.yourDesk", { name, job: titleOf(person.place.jobId) });
			case "lounge":
				return person.place.jobId ? t("studio.where.sofa", { name, state, job: titleOf(person.place.jobId) }) : t("studio.where.lounge", { name });
		}
	};
	return (
		<ul className="sr-only" aria-label={t("studio.people")}>
			{floor.people.map((person) => <li key={person.memberId}>{line(person)}</li>)}
		</ul>
	);
}
