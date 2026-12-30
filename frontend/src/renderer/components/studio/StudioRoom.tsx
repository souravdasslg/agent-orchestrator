// Fork addition (Crew). The Studio's 3D room with what stands over it: name
// tags, speech bubbles and the view's own buttons. Loaded only when Studio
// opens, since it brings Three.js.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Maximize2, Minus, Pencil, Plus, RotateCcw, RotateCw } from "@/components/app-icons";
import { newestIn } from "../../lib/crew/crew-jobs";
import { readCrewPref, writeCrewPref } from "../../lib/crew/crew-prefs";
import type { CrewMark } from "../../lib/crew/crew-next-step";
import type { CrewRoomMessage } from "../../types/crew";
import { CrewStateGlyph } from "../crew/CrewStateGlyph";
import { Pressable } from "../ui/pressable";
import type { RoomPick } from "./room3d/room";
import { RoomStage, type RoomView } from "./room3d/stage";
import { StudioIconAction } from "./StudioIconAction";

const HINT_SEEN = "ao.studio.viewHintSeen";
const BUBBLE_MS = 5_200;
/** Closer than this, in metres, a tag has room to say what its member is doing. */
const CLOSE_UP = 12;
const TAG_GAP = 4;
/** How far a tag stays from the sides, the right one clear of the view's buttons. */
const EDGE = { left: 8, right: 62 };

export interface StudioTag {
	memberId: string;
	name: string;
	mark: CrewMark;
	/** Said for the glyph instead of the crew's own word. */
	markLabel?: string;
	doing: string;
	holdsPen: boolean;
}

function subscribeTheme(listener: () => void): () => void {
	const observer = new MutationObserver(listener);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	return () => observer.disconnect();
}

const isLight = () => document.documentElement.dataset.theme === "light";

type Bubbles = ReadonlyMap<string, { id: string; text: string }>;
const SILENCE: Bubbles = new Map();

/** The last thing said since the session came on screen, by the two members who spoke last. */
function useBubbles(jobId: string | undefined, messages: readonly CrewRoomMessage[] | undefined): Bubbles {
	const [bubbles, setBubbles] = useState(SILENCE);
	const heard = useRef<{ jobId: string | undefined; sequence: number }>(undefined);
	useEffect(() => {
		if (!messages) return;
		const since = heard.current?.jobId === jobId ? heard.current?.sequence : undefined;
		heard.current = { jobId, sequence: newestIn(messages) };
		if (since === undefined) {
			setBubbles(SILENCE);
			return;
		}
		const fresh = messages.flatMap(({ sequence, author, id, text }) => {
			if (sequence <= since || author.kind !== "member") return [];
			const words = text.split("\n").find((line) => line.trim())?.replace(/[`*#]/g, "").trim();
			return words ? [[author.memberId, { id, text: words }] as const] : [];
		});
		if (fresh.length === 0) return;
		setBubbles((current) => {
			const next = new Map(current);
			for (const [memberId, said] of fresh) {
				next.delete(memberId);
				next.set(memberId, said);
			}
			return new Map([...next].slice(-2));
		});
		const ids = new Set(fresh.map(([, { id }]) => id));
		window.setTimeout(() => setBubbles((current) => new Map([...current].filter(([, { id }]) => !ids.has(id)))), BUBBLE_MS);
	}, [jobId, messages]);
	return bubbles;
}

/** The room's own words, for a room that is not the crew's. */
export interface StudioRoomLabels {
	hint: string;
	point: Record<Exclude<RoomPick["kind"], "member">, string>;
}

export interface StudioRoomProps {
	view: Omit<RoomView, "light">;
	tags: readonly StudioTag[];
	jobId: string | undefined;
	messages: readonly CrewRoomMessage[] | undefined;
	stageRef: RefObject<RoomStage | null>;
	onPick: (pick: RoomPick) => void;
	/** Shows the whole room, letting go of whoever is selected. */
	onWholeRoom: () => void;
	labels?: StudioRoomLabels;
}

export default function StudioRoom({ view, tags, jobId, messages, stageRef, onPick, onWholeRoom, labels }: StudioRoomProps) {
	const { t } = useTranslation();
	const hostRef = useRef<HTMLDivElement>(null);
	const tagRefs = useRef(new Map<string, HTMLButtonElement>());
	const bubbleRefs = useRef(new Map<string, HTMLDivElement>());
	const sizes = useRef(new Map<string, { width: number; height: number }>());
	const closeUp = useRef(false);
	const [failed, setFailed] = useState(false);
	const [hovered, setHovered] = useState<{ pick: RoomPick; x: number; y: number }>();
	const [hint, setHint] = useState(() => readCrewPref(HINT_SEEN) === null);
	const light = useSyncExternalStore(subscribeTheme, isLight);
	const bubbles = useBubbles(jobId, messages);
	const pick = useRef(onPick);

	useLayoutEffect(() => {
		pick.current = onPick;
	}, [onPick]);

	const forgetHint = useCallback(() => {
		setHint(false);
		writeCrewPref(HINT_SEEN, "1");
	}, []);

	useEffect(() => {
		if (view.selectedId) forgetHint();
	}, [forgetHint, view.selectedId]);

	/** Stands each tag over its member, the nearest first, lifting one that would cover another. */
	const placeTags = useCallback((stage: RoomStage) => {
		const near = stage.distance < CLOSE_UP;
		if (near !== closeUp.current) {
			closeUp.current = near;
			hostRef.current?.parentElement?.toggleAttribute("data-close-up", near);
			sizes.current.clear();
		}
		const placed: Array<{ x: number; y: number; width: number; height: number }> = [];
		const width = hostRef.current?.clientWidth ?? 0;
		const standing = [...tagRefs.current].flatMap(([id, element]) => {
			const point = stage.tagPoint(id);
			const seen = point && point.x > 0 && point.x < width;
			element.style.visibility = seen ? "" : "hidden";
			return seen ? [{ id, element, point }] : [];
		});
		for (const { id, element, point } of standing.sort((a, b) => b.point.y - a.point.y)) {
			let size = sizes.current.get(id);
			if (!size) {
				size = { width: element.offsetWidth, height: element.offsetHeight };
				sizes.current.set(id, size);
			}
			const box = { x: Math.max(EDGE.left, Math.min(width - EDGE.right - size.width, point.x - size.width / 2)), y: point.y - size.height, ...size };
			for (let tries = 0; tries < placed.length; tries += 1) {
				const under = placed.find((other) => box.x < other.x + other.width + TAG_GAP && box.x + box.width + TAG_GAP > other.x && box.y < other.y + other.height + TAG_GAP && box.y + box.height + TAG_GAP > other.y);
				if (!under) break;
				box.y = under.y - box.height - TAG_GAP;
			}
			placed.push(box);
			element.style.transform = `translate(${Math.round(box.x)}px, ${Math.round(box.y)}px)`;
			const bubble = bubbleRefs.current.get(id);
			if (bubble) bubble.style.transform = `translate(${Math.round(point.x - 26)}px, ${Math.round(box.y - 9)}px) translateY(-100%)`;
		}
	}, []);

	useLayoutEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		let stage: RoomStage;
		try {
			stage = new RoomStage(host, {
				onPick: (picked) => pick.current(picked),
				onHover: (picked, { x, y }) => setHovered(picked ? { pick: picked, x, y } : undefined),
				onMoved: forgetHint,
				onDrawn: placeTags,
			});
		} catch {
			// No WebGL here: the page works without its picture.
			setFailed(true);
			return;
		}
		stageRef.current = stage;
		return () => {
			stageRef.current = null;
			stage.dispose();
		};
	}, [forgetHint, placeTags, stageRef]);

	useLayoutEffect(() => {
		stageRef.current?.show({ ...view, light });
	}, [light, stageRef, view]);

	useLayoutEffect(() => {
		sizes.current.clear();
		if (stageRef.current) placeTags(stageRef.current);
	}, [bubbles, placeTags, stageRef, tags]);

	if (failed) {
		return <p role="status" className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-muted-foreground">{t("studio.noRoom")}</p>;
	}

	const place = hovered && hovered.pick.kind !== "member" ? hovered.pick.kind : undefined;
	const pointedAt = place && (labels?.point[place] ?? t(`studio.point.${place}`));
	return (
		<div className="studio-room absolute inset-0 overflow-hidden" data-testid="studio-room">
			<div ref={hostRef} className="absolute inset-0" data-testid="studio-room-view" />
			<div className="pointer-events-none absolute inset-0 overflow-hidden">
				{tags.map(({ memberId, name, mark, markLabel, doing, holdsPen }) => (
					<Pressable
						key={memberId}
						ref={(element) => {
							if (element) tagRefs.current.set(memberId, element);
							return () => void tagRefs.current.delete(memberId);
						}}
						className="studio-tag"
						tabIndex={-1}
						aria-hidden="true"
						data-studio-tag={memberId}
						data-mark={mark}
						data-selected={view.selectedId === memberId || undefined}
						data-pointed={(hovered?.pick.kind === "member" && hovered.pick.memberId === memberId) || undefined}
						// The crew row is the way in from the keyboard; a tag only takes the pointer.
						onMouseDown={(event) => event.preventDefault()}
						onWheel={(event) => hostRef.current?.firstElementChild?.dispatchEvent(new WheelEvent("wheel", event.nativeEvent))}
						onClick={() => onPick({ kind: "member", memberId })}
					>
						<CrewStateGlyph state={mark} label={markLabel} />
						<span className="font-medium">{name}</span>
						{holdsPen ? <Pencil className="size-icon-xs text-accent-strong" data-studio-pen={memberId} aria-hidden="true" /> : null}
						<span className="studio-tag-doing">{doing}</span>
					</Pressable>
				))}
				{[...bubbles].map(([memberId, { id, text }]) => (
					<div
						key={id}
						ref={(element) => {
							if (element) bubbleRefs.current.set(memberId, element);
							return () => void bubbleRefs.current.delete(memberId);
						}}
						className="studio-bubble"
						aria-hidden="true"
						data-studio-bubble={memberId}
					>
						{text}
					</div>
				))}
				{hovered && pointedAt ? <div className="studio-point" style={{ transform: `translate(${hovered.x + 14}px, ${hovered.y + 16}px)` }}>{pointedAt}</div> : null}
			</div>
			<div className="studio-view-buttons" role="group" aria-label={t("studio.view.controls")}>
				<StudioIconAction size="icon" side="left" label={t("map.zoom.in")} onClick={() => stageRef.current?.zoom(0.72)}><Plus className="size-icon-md" aria-hidden="true" /></StudioIconAction>
				<StudioIconAction size="icon" side="left" label={t("map.zoom.out")} onClick={() => stageRef.current?.zoom(1.38)}><Minus className="size-icon-md" aria-hidden="true" /></StudioIconAction>
				<StudioIconAction size="icon" side="left" label={t("studio.view.turnLeft")} onClick={() => stageRef.current?.turn(-0.6)}><RotateCcw className="size-icon-md" aria-hidden="true" /></StudioIconAction>
				<StudioIconAction size="icon" side="left" label={t("studio.view.turnRight")} onClick={() => stageRef.current?.turn(0.6)}><RotateCw className="size-icon-md" aria-hidden="true" /></StudioIconAction>
				<StudioIconAction size="icon" side="left" label={t("studio.view.whole")} onClick={onWholeRoom}><Maximize2 className="size-icon-md" aria-hidden="true" /></StudioIconAction>
			</div>
			{hint ? <p className="studio-hint" data-testid="studio-view-hint">{labels?.hint ?? t("studio.view.hint")}</p> : null}
		</div>
	);
}
