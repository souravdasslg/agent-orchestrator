// Fork addition (Crew). What the Studio floor shows over the scene as HTML,
// as the floor boards draw it: a name tag over each member's head (status,
// name, the pen while editing, "Called last" on standby), a member's face
// faded over their chair at a job they are away from, each job's title over
// its island or the room, You at your desk, and the crew's speech bubbles
// over their tags (or beside them, where tags stack).
// Placed in board px inside the floor's stage, which scales with the window.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { CrewFace } from "../../crew/CrewFace";
import boards from "../../../lib/studio/floor-boards.json";
import { type BubbleMoment, type BubbleNow, bubbleSpot, fitBubble, postStyle } from "../../../lib/studio/floor-bubbles";
import { AMBER, BLUE, GREEN, MUTED } from "../../../lib/studio/floor-colors";
import { deskSeat, type FloorLayout, type GridPoint, headSeat, ISLAND_SLOTS, iso } from "../../../lib/studio/floor-layout";
import type { FloorIsland, FloorModel, FloorPerson } from "../../../lib/studio/floor-model";
import { headTop } from "../../../lib/studio/floor-throws";

const PENCIL = "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z";

export const STUDIO_PEN_MIME = "application/x-ao-studio-pen";

interface StudioPenDragPayload {
	jobId: string;
	fromMemberId: string;
}

export interface StudioPenDropPayload {
	jobId: string;
	toMemberId: string;
}

export function hasStudioPenDrag(dt: DataTransfer | null | undefined): boolean {
	return dt?.types?.includes(STUDIO_PEN_MIME) ?? false;
}

export function readStudioPenDrag(dt: DataTransfer | null | undefined): StudioPenDragPayload | null {
	try {
		const raw = dt?.getData(STUDIO_PEN_MIME);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<StudioPenDragPayload>;
		if (typeof parsed.jobId === "string" && parsed.jobId && typeof parsed.fromMemberId === "string" && parsed.fromMemberId) {
			return { jobId: parsed.jobId, fromMemberId: parsed.fromMemberId };
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * Where a job's label stands in a slot, in board px, when the boards fix it:
 * over the task wall for the first row; for the second row's right half
 * (two desks at most), on the left, clear of your desk.
 */
const FIXED_LABELS: Readonly<Partial<Record<number, GridPoint>>> = { 0: iso([6.0, 0], 172), 2: [640, 606] };

/** Where a job's label stands, in board px: as fixed for its slot, or on the floor in front of its island. */
function labelAt(island: FloorIsland): GridPoint {
	const fixed = FIXED_LABELS[island.slot];
	if (fixed) return fixed;
	const { corner, edge } = ISLAND_SLOTS[island.slot];
	const { width, depth } = boards.desk;
	const [x, y] = iso([(corner + deskSeat(island.slot, island.desks.length - 1)[0] + width / 2) / 2, edge + depth / 2]);
	return [x, y + 91];
}

/** The room's label, over its screen. */
const ROOM_LABEL = iso([11.95, 0], 166);
/** Where the "You" tag over your desk stands. */
const YOU = iso([10.45, 9.28], 34);
/** Where the lounge's chip stands, for members past its spots. */
const CHIP = iso(boards.lounge.chip as unknown as GridPoint);

interface FloorOverlayProps {
	floor: FloorModel;
	layout: FloorLayout;
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	/** The speech bubbles up now. */
	bubbles?: readonly BubbleNow[];
	selectedMemberId?: string | null;
	selectedJobId?: string | null;
	locatedMemberId?: string | null;
	waitingMemberIds?: ReadonlySet<string>;
	penDropTargetMemberId?: string | null;
	onSelectMember?: (memberId: string, jobId?: string) => void;
	onSelectJob?: (jobId: string) => void;
	onPenDrop?: (payload: StudioPenDropPayload) => void;
	onPenDragTarget?: (memberId: string | null) => void;
}

/** The moments' fixed words, by moment. */
const MOMENT_WORDS = { bell: "studio.say.planReady", kickoff: "studio.say.kickoff", shipped: "studio.say.shipped" } as const satisfies Record<BubbleMoment, string>;

function personJobId(person: FloorPerson): string | undefined {
	switch (person.place.kind) {
		case "island":
		case "room":
		case "yourDesk":
			return person.place.jobId;
		case "lounge":
			return person.place.jobId;
	}
}

export function FloorOverlay({
	floor,
	layout,
	jobs,
	members,
	bubbles = [],
	selectedMemberId,
	selectedJobId,
	locatedMemberId,
	waitingMemberIds,
	penDropTargetMemberId,
	onSelectMember,
	onSelectJob,
	onPenDrop,
	onPenDragTarget,
}: FloorOverlayProps) {
	const { t } = useTranslation();
	// What is drawn from the floor, the jobs and the crew alone stays from frame to frame while the tags and bubbles move.
	const byId = useMemo(() => new Map(members.map((member) => [member.id, member])), [members]);
	const people = useMemo(() => new Map(floor.people.map((person) => [person.memberId, person])), [floor]);
	const awayFaces = useMemo(() => floor.islands.flatMap((island) => [
		...(island.head?.occupant === "away" ? [{ memberId: island.head.memberId, at: headSeat(island.slot) }] : []),
		...island.desks.flatMap((desk, index) => (desk.occupant === "away" ? [{ memberId: desk.memberId, at: deskSeat(island.slot, index) }] : [])),
	].map(({ memberId, at }) => {
		const member = byId.get(memberId);
		const [x, y] = iso(at);
		return member ? (
			<div key={`away-${island.jobId}-${memberId}`} className="studio-away" style={{ left: Math.round(x), top: Math.round(y - 66) }}>
				<CrewFace member={member} size="xs" />
			</div>
		) : null;
	})), [floor, byId]);
	const labels = useMemo(() => {
		const jobOf = (jobId: string) => jobs.find((job) => job.id === jobId);
		return (
			<>
				{floor.islands.map((island) => {
					const job = jobOf(island.jobId);
					return job ? (
						<JobLabel
							key={`label-${island.jobId}`}
							at={labelAt(island)}
							title={job.title}
							branch={job.branch}
							selected={selectedJobId === island.jobId}
							onClick={onSelectJob ? () => onSelectJob(island.jobId) : undefined}
						/>
					) : null;
				})}
				{floor.room && (
					<JobLabel
						at={ROOM_LABEL}
						title={jobOf(floor.room.jobId)?.title ?? ""}
						sub={t(floor.room.phase === "planning" ? "studio.planning" : "studio.planReady")}
						selected={selectedJobId === floor.room.jobId}
						onClick={onSelectJob ? () => onSelectJob(floor.room!.jobId) : undefined}
					/>
				)}
			</>
		);
	}, [floor, jobs, t, selectedJobId, onSelectJob]);
	const chip = useMemo(() => layout.unplaced.length > 0 && (
		// Past the lounge's spots: the rest as one chip by the lounge table, faces overlapped, as Edge-Big-Crew draws it.
		<div className="studio-tag studio-chip" style={{ left: Math.round(CHIP[0]), top: Math.round(CHIP[1] + 17) }}>
			<span className="inline-flex">
				{layout.unplaced.flatMap((memberId) => byId.get(memberId) ?? []).map((member, index, shown) => (
					<span key={member.id} className="studio-chip-face" style={{ marginLeft: index === 0 ? 0 : -5, zIndex: shown.length - index }}>
						<CrewFace member={member} size="xs" />
					</span>
				))}
			</span>
			<span>+{layout.unplaced.length}</span>
		</div>
	), [layout.unplaced, byId]);
	return (
		<div className="pointer-events-none absolute inset-0">
			{awayFaces}
			{layout.people.map(({ memberId, at, pose }) => {
				const member = byId.get(memberId);
				const person = people.get(memberId);
				if (!member || !person) return null;
				const [x, y] = headTop(at, pose);
				const isSelected = selectedMemberId === memberId || penDropTargetMemberId === memberId;
				const isLocated = !isSelected && locatedMemberId === memberId;
				const isWaiting = !isSelected && !isLocated && Boolean(waitingMemberIds?.has(memberId));
				const jobId = personJobId(person);
				const isWriter = member.access === "writes";
				const tagClass = [
					"studio-tag",
					onSelectMember ? "studio-tag-interactive" : "",
					isSelected ? "studio-tag-selected" : "",
					isLocated ? "studio-tag-located" : "",
					isWaiting ? "studio-tag-pulse" : "",
				]
					.filter(Boolean)
					.join(" ");
				return (
					<button
						key={memberId}
						type="button"
						className={tagClass}
						style={{ left: Math.round(x), top: Math.round(y) }}
						data-floor-tag={memberId}
						data-floor-state={person.state}
						data-floor-selected={isSelected ? "true" : undefined}
						data-floor-located={isLocated ? "true" : undefined}
						data-floor-waiting={isWaiting ? "true" : undefined}
						onClick={(event) => {
							if (!onSelectMember) return;
							event.stopPropagation();
							onSelectMember(memberId, jobId);
						}}
						onDragOver={(event) => {
							if (!onPenDrop || !isWriter || person.holdsPen || !hasStudioPenDrag(event.dataTransfer)) return;
							event.preventDefault();
							onPenDragTarget?.(memberId);
						}}
						onDragLeave={() => {
							if (penDropTargetMemberId === memberId) onPenDragTarget?.(null);
						}}
						onDrop={(event) => {
							if (!onPenDrop || !isWriter || person.holdsPen) return;
							const payload = readStudioPenDrag(event.dataTransfer);
							if (!payload || payload.fromMemberId === memberId) return;
							event.preventDefault();
							event.stopPropagation();
							onPenDragTarget?.(null);
							onPenDrop({ jobId: payload.jobId, toMemberId: memberId });
						}}
					>
						<StateGlyph state={person.state} />
						<span>{member.name}</span>
						{person.holdsPen && (
							<span
								className="studio-tag-pen"
								draggable={Boolean(onPenDrop)}
								data-floor-pen={memberId}
								onDragStart={(event) => {
									const penJobId = jobs.find((j) => j.phase === "running" && j.pen === memberId)?.id ?? jobId;
									if (!onPenDrop || !penJobId) return;
									event.dataTransfer.setData(
										STUDIO_PEN_MIME,
										JSON.stringify({ jobId: penJobId, fromMemberId: memberId } satisfies StudioPenDragPayload),
									);
									event.dataTransfer.effectAllowed = "move";
								}}
								onDragEnd={() => onPenDragTarget?.(null)}
							>
								<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={PENCIL} /></svg>
							</span>
						)}
						{person.standby && <span className="studio-tag-sub">{t("studio.calledLast")}</span>}
						{person.next && <span className="studio-tag-sub">{t("studio.next")}</span>}
					</button>
				);
			})}
			{bubbles.map(({ memberId, says, opacity, scale }) => {
				const member = byId.get(memberId);
				const person = people.get(memberId);
				const spot = layout.people.find((candidate) => candidate.memberId === memberId);
				if (!member || !spot) return null;
				const style = "post" in says ? postStyle(person?.place, spot.at, spot.pose) : "above";
				const sub = person?.standby ? t("studio.calledLast") : person?.next ? t("studio.next") : undefined;
				const { left, top, lead } = bubbleSpot(style, says, headTop(spot.at, spot.pose), { name: member.name, pen: !!person?.holdsPen, sub });
				const words = "post" in says ? says.post : t(MOMENT_WORDS[says.moment]);
				return (
					<div key={`says-${memberId}`} className={style === "side" ? "studio-say" : "studio-bub"} style={{ left, top, opacity, transform: `${lead} ${scale}` }} data-floor-bubble={memberId}>
						{fitBubble(words, style)}
					</div>
				);
			})}
			{labels}
			{chip}
			<div className="studio-tag studio-you" style={{ left: Math.round(YOU[0]), top: Math.round(YOU[1] - 9) }}>
				<span>{t("studio.you")}</span>
			</div>
		</div>
	);
}

/** A job's title, with its branch or where its plan is under it. */
function JobLabel({
	at: [x, y],
	title,
	branch,
	sub,
	selected,
	onClick,
}: {
	at: GridPoint;
	title: string;
	branch?: string;
	sub?: string;
	selected?: boolean;
	onClick?: () => void;
}) {
	if (onClick) {
		return (
			<button
				type="button"
				className={`studio-job-label studio-job-label-interactive${selected ? " studio-tag-selected" : ""}`}
				style={{ left: Math.round(x), top: Math.round(y - 44) }}
				onClick={(event) => {
					event.stopPropagation();
					onClick();
				}}
			>
				<span className="studio-job-label-title">{title}</span>
				{branch ? <span className="studio-job-label-sub studio-job-label-branch">{branch}</span> : <span className="studio-job-label-sub">{sub}</span>}
			</button>
		);
	}
	return (
		<div className="studio-job-label" style={{ left: Math.round(x), top: Math.round(y - 44) }}>
			<span className="studio-job-label-title">{title}</span>
			{branch ? <span className="studio-job-label-sub studio-job-label-branch">{branch}</span> : <span className="studio-job-label-sub">{sub}</span>}
		</div>
	);
}

/** The boards' status glyphs, 11 px. */
function StateGlyph({ state }: { state: FloorPerson["state"] }) {
	switch (state) {
		case "working":
			return (
				<svg className="studio-spin" width="11" height="11" viewBox="0 0 16 16">
					<circle cx="8" cy="8" r="5.5" fill="none" stroke={BLUE} strokeWidth="1.8" strokeDasharray="2.4 2.1" />
				</svg>
			);
		case "waiting":
			return <span style={{ display: "inline-flex", width: 11, justifyContent: "center", color: AMBER, fontSize: 12, fontWeight: 700, lineHeight: 1 }}>?</span>;
		case "done":
			return (
				<svg width="11" height="11" viewBox="0 0 16 16">
					<polyline points="3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke={MUTED} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case "ready":
			return (
				<svg width="11" height="11" viewBox="0 0 16 16">
					<polyline points="3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke={GREEN} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		default:
			return (
				<svg width="11" height="11" viewBox="0 0 16 16">
					<circle cx="8" cy="8" r="4" fill="none" stroke="#8a8987" strokeWidth="1.5" />
				</svg>
			);
	}
}
