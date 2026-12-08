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
import { isOpenJob } from "../../../lib/crew/crew-jobs";
import art from "../../../lib/studio/floor-art.json";
import { type Bubble, bubblesNow, goneAt, momentBubbles, planWaitingBubble, postBubbles } from "../../../lib/studio/floor-bubbles";
import { type Rooms, roomsBehind, takeUnread } from "../../../lib/studio/floor-director";
import type { FloorLayout } from "../../../lib/studio/floor-layout";
import type { FloorModel } from "../../../lib/studio/floor-model";
import { floorStill, reducedMotion } from "../../../lib/studio/floor-motion";
import { momentAt } from "../../../lib/studio/floor-player";
import { firstScene, nextScene, type Scene } from "../../../lib/studio/floor-scene";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { ArtDefs, ArtLayer, type LayerMoment, type PlayedRule } from "./FloorArtLayer";
import { FloorOverlay } from "./FloorOverlay";
import { frameMaker } from "./floor-frame";
import { planCardAt } from "./floor-pieces";
import FloorScene from "./FloorScene";
import { FRAME } from "./floor-stage";
import { PlanCard } from "./PlanCard";

/** What plays on your desk while a plan comes to it, as Your Yes plays it. */
const YES_PLAY: readonly PlayedRule[] = art.yes.play;

interface StudioFloorProps {
	floor: FloorModel;
	jobs: readonly CrewJob[];
	members: readonly CrewMember[];
	/** Change plan: the room, at the job. */
	onOpenRoom: (jobId: string) => void;
}

/**
 * The floor's data: its rooms, the scene and the bubbles. What moves every
 * frame lives in FloorFrame, so none of this runs again for a frame.
 */
export default function StudioFloor({ floor, jobs, members, onOpenRoom }: StudioFloorProps) {
	const [box, setBox] = useState<HTMLDivElement | null>(null);
	const size = useSize(box);
	const openJobs = useMemo(() => jobs.filter(isOpenJob), [jobs]);
	const rooms = useCrewRooms(openJobs);
	const { scene, playing, onPlayed } = useFloorPlayback(floor, jobs, rooms);
	// The floor's clock: every loop on it counts from when it came on screen, as a board's count from its page's load.
	const [clock] = useState(() => performance.now());
	const { bubbles, onGone } = useBubbles(scene, rooms, members);

	return (
		<div ref={setBox} className="absolute inset-0" style={{ background: art.frame.background }} data-testid="studio-floor-stage" data-floor-playing={playing || undefined}>
			<FloorFrame
				size={size}
				scene={scene}
				clock={clock}
				jobs={jobs}
				members={members}
				bubbles={bubbles}
				onPlayed={onPlayed}
				onBubblesGone={onGone}
				onOpenRoom={onOpenRoom}
			/>
		</div>
	);
}

interface FloorFrameProps {
	size?: { width: number; height: number };
	scene: Scene;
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
}

/** The floor on screen, frame by frame: the playback's moment and the bubbles' clock tick here. */
function FloorFrame({ size, scene, clock, jobs, members, bubbles, onPlayed, onBubblesGone, onOpenRoom }: FloorFrameProps) {
	const seconds = usePlaybackClock(scene, onPlayed);
	const playing = !!scene.playback && seconds < scene.playback.length;
	const moment = useMemo(() => (playing && scene.playback ? momentAt(scene.playback, seconds) : undefined), [playing, scene.playback, seconds]);
	const [makeFrame] = useState(frameMaker);
	const { floor: shownFloor, people, drawing } = useMemo(() => makeFrame(scene, moment, clock, jobs, members), [makeFrame, scene, moment, clock, jobs, members]);
	const now = useBubbleClock(bubbles, onBubblesGone);
	const bubblesUp = useMemo(() => bubblesNow(bubbles, now, reducedMotion()), [bubbles, now]);
	const planJob = jobs.find((job) => job.id === shownFloor.planJobId && job.phase === "awaiting_approval");
	const carrier = planJob && reducedMotion() ? shownFloor.people.find((person) => person.place.kind === "yourDesk")?.memberId : undefined;
	const shownBubbles = useMemo(() => planWaitingBubble(bubblesUp, carrier), [bubblesUp, carrier]);
	const card = planCardAt(moment?.bell);
	// Your Yes on your desk, from the Captain's arrival: the bell, its waves, the lamp, the monitor's "?" and the dim.
	const bell = moment?.bell;
	const yesMoment = useMemo<LayerMoment>(() => ({ rules: YES_PLAY, at: bell === undefined ? undefined : bell / art.yes.seconds }), [bell]);
	// Walkers out of a kickoff's room show their tags once they sit.
	const shownLayout: FloorLayout = useMemo(() => ({ people: people.filter((person) => !moment?.untagged.has(person.memberId)), unplaced: scene.layout.unplaced }), [people, moment, scene.layout]);

	const fit = size ? Math.min(size.width / FRAME.width, size.height / FRAME.height) : 0;
	if (!size || fit <= 0) return null;
	// Pictures are drawn for the device's pixels, in steps, so resizing the window doesn't redraw them on every frame.
	const scale = Math.ceil(fit * Math.min(2, window.devicePixelRatio || 1) * 4) / 4;
	const stage: CSSProperties = {
		position: "absolute",
		left: (size.width - FRAME.width * fit) / 2,
		top: (size.height - FRAME.height * fit) / 2,
		width: FRAME.width * fit,
		height: FRAME.height * fit,
	};

	return (
		<div style={stage}>
			<style>{art.loops.css}</style>
			<ArtDefs defs={art.defs} />
			<ArtLayer inner={drawing.back} clock={clock} />
			<FloorScene pieces={drawing.pieces} scale={scale} clock={clock} />
			<ArtLayer inner={drawing.carried} clock={clock} loops={false} />
			<ArtLayer inner={drawing.front} clock={clock} moment={yesMoment} />
			<div style={boardFrame(fit)}>
				<FloorOverlay floor={shownFloor} layout={shownLayout} jobs={jobs} members={members} bubbles={shownBubbles} />
			</div>
			<ArtLayer inner={drawing.top} clock={clock} loops={false} />
			{drawing.confetti.map(({ jobId, svg, rules, at }) => (
				<ArtLayer key={jobId} inner={svg} clock={clock} loops={false} moment={{ rules, at }} />
			))}
			{planJob && card.opacity > 0 ? (
				<div className="pointer-events-none" style={boardFrame(fit)}>
					<PlanCard key={planJob.id} job={planJob} members={members} box={art.yes.card} style={card} onChange={() => onOpenRoom(planJob.id)} />
				</div>
			) : null}
		</div>
	);
}

/**
 * The scene on screen. What changes while its playback plays waits for it to
 * end, then plays on from there, in one go however many polls it took. A
 * floor waits for its rooms to catch up, so a call and the walk it starts
 * play in order.
 */
function useFloorPlayback(floor: FloorModel, jobs: readonly CrewJob[], rooms: Rooms): { scene: Scene; playing: boolean; onPlayed: (scene: Scene) => void } {
	const [scene, setScene] = useState<Scene>(() => firstScene(floor));
	const [played, setPlayed] = useState<Scene>();
	const read = useRef(new Map<string, number>());
	const [since] = useState(() => new Date().toISOString());
	const playing = !!scene.playback && scene.playback.length > 0 && played !== scene;

	useEffect(() => {
		if (playing || roomsBehind(jobs, rooms)) return;
		const next = nextScene(scene, floor, jobs, takeUnread(read.current, rooms, since), floorStill(), performance.now());
		if (next) setScene(next);
	}, [floor, jobs, rooms, since, scene, playing]);

	return { scene, playing, onPlayed: setPlayed };
}

/** Seconds into the scene's playback, ticking each frame until it has played; 0 before its first frame. */
function usePlaybackClock(scene: Scene, onPlayed: (scene: Scene) => void): number {
	const [clock, setClock] = useState<{ scene: Scene; seconds: number }>();
	useEffect(() => {
		const { playback } = scene;
		if (!playback) return;
		let frame = 0;
		const tick = () => {
			const seconds = floorStill() ? playback.length : (performance.now() - scene.started) / 1000;
			setClock({ scene, seconds });
			if (seconds < playback.length) frame = requestAnimationFrame(tick);
			else onPlayed(scene);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [scene, onPlayed]);
	return clock?.scene === scene ? clock.seconds : 0;
}

/**
 * The speech bubbles: each member's room posts since the floor came on
 * screen, and the fixed words of the moments that play. They go once none is
 * up or due.
 */
function useBubbles(scene: Scene, rooms: Rooms, members: readonly CrewMember[]): { bubbles: Bubble[]; onGone: (at: number) => void } {
	const [bubbles, setBubbles] = useState<Bubble[]>([]);
	const read = useRef(new Map<string, number>());
	const [since] = useState(() => new Date().toISOString());
	const captainId = members.find((member) => member.role === "captain")?.id;

	useEffect(() => {
		const messages = takeUnread(read.current, rooms, since);
		if (messages.length === 0) return;
		const fresh = postBubbles(messages, performance.now());
		if (fresh.length > 0) setBubbles((current) => [...current, ...fresh]);
	}, [rooms, since]);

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

/** The page's clock while any bubble is up or due, ticking each frame. */
function useBubbleClock(bubbles: readonly Bubble[], onGone: (at: number) => void): number {
	const [now, setNow] = useState(() => performance.now());
	useEffect(() => {
		if (bubbles.length === 0) return;
		let frame = 0;
		const tick = () => {
			const at = performance.now();
			setNow(at);
			if (bubbles.some((bubble) => goneAt(bubble) > at)) frame = requestAnimationFrame(tick);
			else onGone(at);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [bubbles, onGone]);
	return now;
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
