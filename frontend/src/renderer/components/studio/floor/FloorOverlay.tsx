// Fork addition (Crew). What the Studio floor shows over the scene as HTML,
// as the floor boards draw it: a name tag over each member's head (status,
// name, the pen while editing, "Called last" on standby), a member's face
// faded over their chair at a job they are away from, each job's title over
// its island or the room, You at your desk, and the crew's speech bubbles
// over their tags (or beside them, where tags stack).
// Placed in board px inside the floor's stage, which scales with the window.
import { useTranslation } from "react-i18next";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { CrewFace } from "../../crew/CrewFace";
import boards from "../../../lib/studio/floor-boards.json";
import { type BubbleMoment, type BubbleNow, bubbleSpot, fitBubble, postStyle } from "../../../lib/studio/floor-bubbles";
import { seatGx } from "../../../lib/studio/floor-draw";
import { deskSeat, type FloorLayout, type GridPoint, headSeat, ISLAND_SLOTS, iso } from "../../../lib/studio/floor-layout";
import type { FloorIsland, FloorModel, FloorPerson } from "../../../lib/studio/floor-model";
import { headTop } from "./floor-pieces";

const PENCIL = "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z";

/** Where a job's label stands, in board px: over the task wall for the first row, on the floor in front of a second-row island. */
export function labelAt(island: FloorIsland): GridPoint {
	if (island.slot === 0) return iso([6.0, 0], 172);
	const { corner, edge } = ISLAND_SLOTS[island.slot];
	const { width, depth } = boards.desk;
	// The second row's right half with two desks or fewer: its label sits left, clear of your desk.
	if (corner === ISLAND_SLOTS[2].corner && island.desks.length <= 2) return [640, 606];
	const [x, y] = iso([(corner + seatGx(corner, island.desks.length - 1) + width / 2) / 2, edge + depth / 2]);
	return [x, y + 91];
}

/** The room's label, over its screen. */
const ROOM_LABEL = iso([11.95, 0], 166);
/** Where the lounge's chip stands, for members past its spots. */
const CHIP = iso(boards.lounge.chip as unknown as GridPoint);

interface FloorOverlayProps {
	floor: FloorModel;
	layout: FloorLayout;
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	/** The speech bubbles up now. */
	bubbles?: readonly BubbleNow[];
}

/** The moments' fixed words, by moment. */
const MOMENT_WORDS = { bell: "studio.say.planReady", kickoff: "studio.say.kickoff", shipped: "studio.say.shipped" } as const satisfies Record<BubbleMoment, string>;

export function FloorOverlay({ floor, layout, jobs, members, bubbles = [] }: FloorOverlayProps) {
	const { t } = useTranslation();
	const byId = new Map(members.map((member) => [member.id, member]));
	const jobOf = (jobId: string) => jobs.find((job) => job.id === jobId);
	const people = new Map(floor.people.map((person) => [person.memberId, person]));
	const [youX, youY] = iso([10.45, 9.28], 34);
	return (
		<div className="pointer-events-none absolute inset-0" aria-hidden="true">
			{floor.islands.flatMap((island) => [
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
			}))}
			{layout.people.map(({ memberId, at, pose }) => {
				const member = byId.get(memberId);
				const person = people.get(memberId);
				if (!member || !person) return null;
				const [x, y] = headTop(at, pose);
				return (
					<div key={memberId} className="studio-tag" style={{ left: Math.round(x), top: Math.round(y - 21) }} data-floor-tag={memberId}>
						<StateGlyph state={person.state} />
						<span>{member.name}</span>
						{person.holdsPen && (
							<span className="studio-tag-pen">
								<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={PENCIL} /></svg>
							</span>
						)}
						{person.standby && <span className="studio-tag-sub">{t("studio.calledLast")}</span>}
						{person.next && <span className="studio-tag-sub">{t("studio.next")}</span>}
					</div>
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
			{floor.islands.map((island) => {
				const job = jobOf(island.jobId);
				return job ? <JobLabel key={`label-${island.jobId}`} at={labelAt(island)} title={job.title} branch={job.branch} /> : null;
			})}
			{floor.room && (
				<JobLabel at={ROOM_LABEL} title={jobOf(floor.room.jobId)?.title ?? ""} sub={t(floor.room.phase === "planning" ? "studio.planning" : "studio.planReady")} />
			)}
			{layout.unplaced.length > 0 && (
				// Past the lounge's spots: the rest as one chip by the lounge table, faces overlapped, as Edge-Big-Crew draws it.
				<div className="studio-tag studio-chip" style={{ left: Math.round(CHIP[0]), top: Math.round(CHIP[1] - 4) }}>
					<span className="inline-flex">
						{layout.unplaced.flatMap((memberId) => byId.get(memberId) ?? []).map((member, index, shown) => (
							<span key={member.id} className="studio-chip-face" style={{ marginLeft: index === 0 ? 0 : -5, zIndex: shown.length - index }}>
								<CrewFace member={member} size="xs" />
							</span>
						))}
					</span>
					<span>+{layout.unplaced.length}</span>
				</div>
			)}
			<div className="studio-tag" style={{ left: Math.round(youX), top: Math.round(youY - 30), padding: "0 9px" }}>
				<span>{t("studio.you")}</span>
			</div>
		</div>
	);
}

/** A job's title, with its branch or where its plan is under it. */
function JobLabel({ at: [x, y], title, branch, sub }: { at: GridPoint; title: string; branch?: string; sub?: string }) {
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
					<circle cx="8" cy="8" r="5.5" fill="none" stroke="#60a5fa" strokeWidth="1.8" strokeDasharray="2.4 2.1" />
				</svg>
			);
		case "waiting":
			return <span style={{ display: "inline-flex", width: 11, justifyContent: "center", color: "#f59e0b", fontSize: 12, fontWeight: 700, lineHeight: 1 }}>?</span>;
		case "done":
			return (
				<svg width="11" height="11" viewBox="0 0 16 16">
					<polyline points="3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="#a9a8a5" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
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
