// Fork addition (Crew). The Studio floor: the approved floor boards drawn
// from the project's crew jobs and members. The boards' frame fits the window
// (letterboxed, never cropped) and holds four layers at one scale: the room
// behind everyone as SVG, the middle (glass, meeting room, islands, people) in
// Three.js where depth decides who hides whom, the furniture in front of
// everyone as SVG, the name tags as HTML, and paper planes over them all.
// When the floor changes or a member @mentions another in an open job's room,
// the director's moments play on it (walks, the island going up, planes); a
// hidden window or reduced motion shows the new floor at once. A member's room
// posts and the moments' fixed words pop up as speech bubbles over their
// heads. While a plan waits for your yes, its card lies on the floor by your
// desk with Change plan and Approve plan. The boards'
// free-running loops (steam, the neon, the screens' pulses, blinks on the
// sofa) run as the boards' own CSS on one clock for the whole floor. The
// floor's look is an illustration, an exception to DESIGN.md.
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCrewRooms } from "../../../hooks/useCrew";
import { captainOf, type CrewRooms, isOpenJob } from "../../../lib/crew/crew-jobs";
import art from "../../../lib/studio/floor-art.json";
import { type Bubble, bubblesNow, bubbleWakeAt, goneAt, momentBubbles, planWaitingBubble, postBubbles } from "../../../lib/studio/floor-bubbles";
import { roomsBehind, takeUnread } from "../../../lib/studio/floor-director";
import { clientToBoard, hitTestFloor } from "../../../lib/studio/floor-hit";
import type { FloorLayout } from "../../../lib/studio/floor-layout";
import type { FloorModel } from "../../../lib/studio/floor-model";
import { floorStill, reducedMotion } from "../../../lib/studio/floor-motion";
import { momentAt } from "../../../lib/studio/floor-player";
import { firstScene, nextScene, type Scene } from "../../../lib/studio/floor-scene";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { ArtDefs, ArtLayer, type PlayedRule } from "./FloorArtLayer";
import { FloorOverlay, hasStudioPenDrag, readStudioPenDrag, type StudioPenDropPayload } from "./FloorOverlay";
import { frameMaker } from "./floor-frame";
import FloorScene from "./FloorScene";
import { FRAME } from "./floor-stage";
import { PlanCard, planCardAt } from "./PlanCard";

/** What plays on your desk while a plan comes to it, as Your Yes plays it. */
const YES_PLAY: readonly PlayedRule[] = art.yes.play;

interface StudioFloorProps {
	floor: FloorModel;
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	/** Change plan: the room, at the job. */
	onOpenRoom: (jobId: string) => void;
	selectedMemberId?: string | null;
	selectedJobId?: string | null;
	locatedMemberId?: string | null;
	waitingMemberIds?: ReadonlySet<string>;
	onSelectMember?: (memberId: string, jobId?: string) => void;
	onSelectJob?: (jobId: string) => void;
	onPenDrop?: (payload: StudioPenDropPayload) => void;
	/** Optional pre-fetched rooms map from StudioScreen to avoid duplicate polling. */
	rooms?: CrewRooms;
	/** Optional popover element positioned in unscaled stage coords over the floor. */
	overlaySlot?: (ctx: { layout: FloorLayout; fit: number; stageWidth: number; stageHeight: number }) => React.ReactNode;
}

/**
 * The floor's data: its rooms, the scene and the bubbles. What moves every
 * frame lives in FloorFrame, so none of this runs again for a frame.
 */
export default function StudioFloor({
	floor,
	jobs,
	members,
	onOpenRoom,
	selectedMemberId,
	selectedJobId,
	locatedMemberId,
	waitingMemberIds,
	onSelectMember,
	onSelectJob,
	onPenDrop,
	rooms: providedRooms,
	overlaySlot,
}: StudioFloorProps) {
	const [box, setBox] = useState<HTMLDivElement | null>(null);
	const size = useSize(box);
	const openJobs = useMemo(() => (providedRooms ? [] : jobs.filter(isOpenJob)), [jobs, providedRooms]);
	const fetchedRooms = useCrewRooms(openJobs);
	const rooms = providedRooms ?? fetchedRooms;
	// When the floor came on screen: its clock for loops, and the wall-clock cutoff so older room messages never fly.
	const [born] = useState(() => ({ clock: performance.now(), since: new Date().toISOString() }));
	const { scene, playing, onPlayed } = useFloorPlayback(floor, jobs, rooms, born.since);
	const { bubbles, onGone } = useBubbles(scene, rooms, members, born.since);

	return (
		<div ref={setBox} className="absolute inset-0" style={{ background: art.frame.background }} data-testid="studio-floor-stage" data-floor-playing={playing || undefined}>
			<FloorFrame
				size={size}
				scene={scene}
				playing={playing}
				clock={born.clock}
				jobs={jobs}
				members={members}
				bubbles={bubbles}
				onPlayed={onPlayed}
				onBubblesGone={onGone}
				onOpenRoom={onOpenRoom}
				selectedMemberId={selectedMemberId}
				selectedJobId={selectedJobId}
				locatedMemberId={locatedMemberId}
				waitingMemberIds={waitingMemberIds}
				onSelectMember={onSelectMember}
				onSelectJob={onSelectJob}
				onPenDrop={onPenDrop}
				overlaySlot={overlaySlot}
			/>
		</div>
	);
}

interface FloorFrameProps {
	size?: { width: number; height: number };
	scene: Scene;
	playing: boolean;
	/** When the floor came on screen, on the page's clock. */
	clock: number;
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	bubbles: readonly Bubble[];
	/** The scene's playback has played to its end. */
	onPlayed: (scene: Scene) => void;
	/** No bubble is up or due any more at `at`, on the page's clock. */
	onBubblesGone: (at: number) => void;
	onOpenRoom: (jobId: string) => void;
	selectedMemberId?: string | null;
	selectedJobId?: string | null;
	locatedMemberId?: string | null;
	waitingMemberIds?: ReadonlySet<string>;
	onSelectMember?: (memberId: string, jobId?: string) => void;
	onSelectJob?: (jobId: string) => void;
	onPenDrop?: (payload: StudioPenDropPayload) => void;
	overlaySlot?: (ctx: { layout: FloorLayout; fit: number; stageWidth: number; stageHeight: number }) => React.ReactNode;
}

/** The floor on screen, frame by frame: one clock drives both the playback and the bubbles. */
function FloorFrame({
	size,
	scene,
	playing,
	clock,
	jobs,
	members,
	bubbles,
	onPlayed,
	onBubblesGone,
	onOpenRoom,
	selectedMemberId,
	selectedJobId,
	locatedMemberId,
	waitingMemberIds,
	onSelectMember,
	onSelectJob,
	onPenDrop,
	overlaySlot,
}: FloorFrameProps) {
	const stageRef = useRef<HTMLDivElement | null>(null);
	const [penDropTarget, setPenDropTarget] = useState<string | null>(null);
	const { now, seconds } = useFloorClock(scene, playing, bubbles, onPlayed, onBubblesGone);
	const active = playing && !!scene.playback && seconds < scene.playback.length;
	const moment = useMemo(() => (active && scene.playback ? momentAt(scene.playback, seconds) : undefined), [active, scene.playback, seconds]);
	const [makeFrame] = useState(frameMaker);
	const { floor: shownFloor, people, drawing } = useMemo(() => makeFrame(scene, moment, clock, jobs, members), [makeFrame, scene, moment, clock, jobs, members]);
	const bubblesUp = useMemo(() => bubblesNow(bubbles, now, reducedMotion()), [bubbles, now]);
	const planJob = jobs.find((job) => job.id === shownFloor.planJobId && job.phase === "awaiting_approval");
	const planJobId = planJob?.id;
	const openPlanRoom = useCallback(() => {
		if (planJobId) onOpenRoom(planJobId);
	}, [onOpenRoom, planJobId]);
	const carrier = planJob && reducedMotion() ? shownFloor.people.find((person) => person.place.kind === "yourDesk")?.memberId : undefined;
	const shownBubbles = useMemo(() => planWaitingBubble(bubblesUp, carrier), [bubblesUp, carrier]);
	// Your Yes on your desk and the plan card, from the Captain's arrival.
	const yesAt = moment?.bell === undefined ? undefined : moment.bell / art.yes.seconds;
	const card = useMemo(() => planCardAt(yesAt), [yesAt]);
	const cardStyle = useMemo<CSSProperties>(() => ({ left: art.yes.card.left, top: art.yes.card.top, width: art.yes.card.width, ...card }), [card]);
	// Walkers out of a kickoff's room show their tags once they sit.
	const shownLayout: FloorLayout = useMemo(() => ({ people: people.filter((person) => !moment?.untagged.has(person.memberId)), unplaced: scene.layout.unplaced }), [people, moment, scene.layout]);

	const fit = size ? Math.min(size.width / FRAME.width, size.height / FRAME.height) : 0;
	if (!size || fit <= 0) return null;
	// Pictures are drawn for the device's pixels, in steps, so resizing the window doesn't redraw them on every frame.
	const scale = Math.ceil(fit * Math.min(2, window.devicePixelRatio || 1) * 4) / 4;
	const board = boardFrame(fit);
	const stage: CSSProperties = {
		position: "absolute",
		left: (size.width - FRAME.width * fit) / 2,
		top: (size.height - FRAME.height * fit) / 2,
		width: FRAME.width * fit,
		height: FRAME.height * fit,
	};

	const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
		if (!onSelectMember && !onSelectJob) return;
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect || fit <= 0) return;
		const [bx, by] = clientToBoard(event.clientX, event.clientY, rect, fit);
		const hit = hitTestFloor(bx, by, shownFloor);
		if (!hit) return;
		if (hit.kind === "member") onSelectMember?.(hit.memberId, hit.jobId);
		else onSelectJob?.(hit.jobId);
	};

	const handleStageDragOver = (event: React.DragEvent<HTMLDivElement>) => {
		if (!onPenDrop || !hasStudioPenDrag(event.dataTransfer)) return;
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect || fit <= 0) return;
		const [bx, by] = clientToBoard(event.clientX, event.clientY, rect, fit);
		const hit = hitTestFloor(bx, by, shownFloor);
		if (hit?.kind === "member") {
			const targetMember = members.find((m) => m.id === hit.memberId);
			if (targetMember?.access === "writes") {
				event.preventDefault();
				setPenDropTarget(hit.memberId);
				return;
			}
		}
		if (penDropTarget) setPenDropTarget(null);
	};

	const handleStageDrop = (event: React.DragEvent<HTMLDivElement>) => {
		if (!onPenDrop) return;
		const payload = readStudioPenDrag(event.dataTransfer);
		setPenDropTarget(null);
		if (!payload) return;
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect || fit <= 0) return;
		const [bx, by] = clientToBoard(event.clientX, event.clientY, rect, fit);
		const hit = hitTestFloor(bx, by, shownFloor);
		if (hit?.kind === "member" && hit.memberId !== payload.fromMemberId) {
			const targetMember = members.find((m) => m.id === hit.memberId);
			if (targetMember?.access === "writes") {
				event.preventDefault();
				onPenDrop({ jobId: payload.jobId, toMemberId: hit.memberId });
			}
		}
	};

	return (
		<div
			ref={stageRef}
			style={stage}
			onClick={handleStageClick}
			onDragOver={handleStageDragOver}
			onDrop={handleStageDrop}
		>
			<style>{art.loops.css}</style>
			<ArtDefs defs={art.defs} />
			<ArtLayer inner={drawing.back} clock={clock} />
			<FloorScene pieces={drawing.pieces} scale={scale} clock={clock} />
			<ArtLayer inner={drawing.carried} clock={clock} loops={false} />
			<ArtLayer inner={drawing.front} clock={clock} rules={YES_PLAY} at={yesAt} />
			<div style={board}>
				<FloorOverlay
					floor={shownFloor}
					layout={shownLayout}
					jobs={jobs}
					members={members}
					bubbles={shownBubbles}
					selectedMemberId={selectedMemberId}
					selectedJobId={selectedJobId}
					locatedMemberId={locatedMemberId}
					waitingMemberIds={waitingMemberIds}
					penDropTargetMemberId={penDropTarget}
					onSelectMember={onSelectMember}
					onSelectJob={onSelectJob}
					onPenDrop={onPenDrop}
					onPenDragTarget={setPenDropTarget}
				/>
			</div>
			<ArtLayer inner={drawing.top} clock={clock} loops={false} />
			{drawing.confetti.map(({ jobId, svg, rules, at }) => (
				<ArtLayer key={jobId} inner={svg} clock={clock} loops={false} rules={rules} at={at} />
			))}
			{planJob && card.opacity > 0 ? (
				<div className="pointer-events-none" style={board}>
					<PlanCard key={planJob.id} job={planJob} members={members} style={cardStyle} onChange={openPlanRoom} />
				</div>
			) : null}
			{overlaySlot ? (
				<div className="pointer-events-none absolute inset-0">
					{overlaySlot({
						layout: shownLayout,
						fit,
						stageWidth: Math.round(FRAME.width * fit),
						stageHeight: Math.round(FRAME.height * fit),
					})}
				</div>
			) : null}
		</div>
	);
}

/** Tracks which messages a consumer has read in each room since `since`. */
function useUnread(since: string) {
	const read = useRef(new Map<string, number>());
	return useCallback((rooms: CrewRooms) => takeUnread(read.current, rooms, since), [since]);
}

/**
 * The scene on screen. What changes while its playback plays waits for it to
 * end, then plays on from there, in one go however many polls it took. A
 * floor waits for its rooms to catch up, so a call and the walk it starts
 * play in order.
 */
function useFloorPlayback(floor: FloorModel, jobs: readonly CrewJob[], rooms: CrewRooms, since: string): { scene: Scene; playing: boolean; onPlayed: (scene: Scene) => void } {
	const [scene, setScene] = useState<Scene>(() => firstScene(floor));
	const [played, setPlayed] = useState<Scene>();
	const take = useUnread(since);
	const playing = !!scene.playback && scene.playback.length > 0 && played !== scene;

	useEffect(() => {
		if (playing || roomsBehind(jobs, rooms)) return;
		const next = nextScene(scene, floor, jobs, take(rooms), floorStill(), performance.now());
		if (next) setScene(next);
	}, [floor, jobs, rooms, take, scene, playing]);

	return { scene, playing, onPlayed: setPlayed };
}

/**
 * The speech bubbles: each member's room posts since the floor came on
 * screen, and the fixed words of the moments that play. They go once none is
 * up or due.
 */
function useBubbles(scene: Scene, rooms: CrewRooms, members: readonly CrewMember[], since: string): { bubbles: Bubble[]; onGone: (at: number) => void } {
	const [bubbles, setBubbles] = useState<Bubble[]>([]);
	const take = useUnread(since);
	const captainId = captainOf(members)?.id;

	useEffect(() => {
		const messages = take(rooms);
		if (messages.length === 0) return;
		const fresh = postBubbles(messages, performance.now());
		if (fresh.length > 0) setBubbles((current) => [...current, ...fresh]);
	}, [rooms, take]);

	const said = useRef<Scene | undefined>(undefined);
	useEffect(() => {
		if (!scene.playback || said.current === scene) return;
		said.current = scene;
		const fresh = momentBubbles(scene.playback, scene.started, captainId);
		if (fresh.length > 0) setBubbles((current) => [...current, ...fresh]);
	}, [scene, captainId]);

	const onGone = useCallback((at: number) => setBubbles((current) => current.filter((bubble) => goneAt(bubble) > at)), []);
	return { bubbles, onGone };
}

/**
 * One clock for the floor frame: ticks on animation frames while playback runs
 * or a bubble is actively popping/fading, sleeps until the next bubble change
 * when bubbles sit still, and stops when neither needs it.
 */
function useFloorClock(scene: Scene, playing: boolean, bubbles: readonly Bubble[], onPlayed: (scene: Scene) => void, onBubblesGone: (at: number) => void): { now: number; seconds: number } {
	const [tick, setTick] = useState<{ scene: Scene; now: number }>(() => ({ scene, now: performance.now() }));
	useEffect(() => {
		if (!playing && bubbles.length === 0) return;
		let frame = 0;
		let timer = 0;
		const run = () => {
			frame = 0;
			timer = 0;
			const at = performance.now();
			let stillPlaying = playing;
			if (playing && scene.playback) {
				if (floorStill() || (at - scene.started) / 1000 >= scene.playback.length) {
					stillPlaying = false;
					onPlayed(scene);
				}
			}
			const clockNow = playing && scene.playback && floorStill() ? scene.started + scene.playback.length * 1000 : at;
			setTick({ scene, now: clockNow });
			const wake = bubbles.length > 0 ? bubbleWakeAt(bubbles, at, reducedMotion()) : undefined;
			if (bubbles.length > 0 && wake === undefined) onBubblesGone(at);
			if (stillPlaying || wake === "frame") frame = requestAnimationFrame(run);
			else if (wake !== undefined) timer = window.setTimeout(run, Math.max(1, Math.ceil(wake - at)));
		};
		frame = requestAnimationFrame(run);
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	}, [scene, playing, bubbles, onPlayed, onBubblesGone]);
	const seconds = playing && scene.playback ? (tick.scene === scene ? Math.max(0, (tick.now - scene.started) / 1000) : 0) : (scene.playback?.length ?? 0);
	const now = tick.scene === scene ? tick.now : Math.max(tick.now, scene.started);
	return { now, seconds };
}

/** The boards' frame in board px, scaled to fit: for what is placed in board px (the tags, the plan card). */
function boardFrame(fit: number): CSSProperties {
	return { position: "absolute", left: 0, top: 0, width: FRAME.width, height: FRAME.height, transform: `scale(${fit})`, transformOrigin: "0 0" };
}

function useSize(element: HTMLElement | null): { width: number; height: number } | undefined {
	const [size, setSize] = useState<{ width: number; height: number }>();
	useEffect(() => {
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
		observer.observe(element);
		return () => observer.disconnect();
	}, [element]);
	return size;
}
