// Fork addition (Crew). The Studio's 3D room with what stands over it: name
// tags, speech bubbles and the view's own buttons. Loaded only when Studio
// opens, since it brings Three.js. Where `office` is set it is the office
// unless the user or their computer would rather have the simple room.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Maximize2, Minus, Pencil, Plus, RotateCcw, RotateCw } from "@/components/app-icons";
import { newestIn } from "../../lib/crew/crew-jobs";
import { readCrewPref, writeCrewPref } from "../../lib/crew/crew-prefs";
import type { CrewMark } from "../../lib/crew/crew-next-step";
import { opensOffice, rememberOffice } from "../../lib/studio/office-choice";
import type { InReach } from "../../lib/studio/office-things";
import { isEditableElement } from "../../lib/shell/page-escape";
import { cn } from "../../lib/utils";
import type { CrewRoomMessage } from "../../types/crew";
import { CrewStateGlyph } from "../crew/CrewStateGlyph";
import { ShortcutCaps } from "../ui/kbd";
import { Pressable } from "../ui/pressable";
import { OFFICE_HOURS, OfficeControls } from "./OfficeControls";
import type { RoomPick } from "./room3d/room";
import type { GameNews, RoomView, SmallTalk, SmallTalker, StudioStage, Vantage } from "./studio-stage";
import { StudioIconAction } from "./StudioIconAction";
import type { OfficeSettings } from "./useOfficeSettings";
import { useStudioStage } from "./useStudioStage";

const HINT_SEEN = "ao.studio.viewHintSeen";
const WALKED = "ao.studio.walked";
const BUBBLE_MS = 5_200;
const SMALL_TALK_MS = 3_600;
/** How long a line about the room itself stays. */
const NOTICE_MS = 9_000;
/** And one about your throw. */
const NEWS_MS = 1_800;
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

export interface StudioRoomProps {
	view: Omit<RoomView, "light">;
	tags: readonly StudioTag[];
	/** The crew session whose messages are shown as they are said. */
	jobId?: string;
	messages?: readonly CrewRoomMessage[];
	stageRef: RefObject<StudioStage | null>;
	onPick: (pick: RoomPick) => void;
	/** Shows the whole room, letting go of whoever is selected. */
	onWholeRoom: () => void;
	/** Opens the office instead of the simple room. */
	office?: boolean;
	/** Where the office is seen from; nothing in the simple room. */
	onVantage?: (vantage: Vantage | undefined) => void;
	settings: OfficeSettings;
	onUse?: (used: InReach) => void;
}

export default function StudioRoom({ view, tags, jobId, messages, stageRef, onPick, onWholeRoom, office = false, onVantage, settings, onUse }: StudioRoomProps) {
	const { t } = useTranslation();
	const roomRef = useRef<HTMLDivElement>(null);
	const hostRef = useRef<HTMLDivElement>(null);
	const tagRefs = useRef(new Map<string, HTMLButtonElement>());
	const bubbleRefs = useRef(new Map<string, HTMLDivElement>());
	const sizes = useRef(new Map<string, { width: number; height: number }>());
	const closeUp = useRef(false);
	const talkRef = useRef<HTMLDivElement>(null);
	const aimRef = useRef<HTMLDivElement>(null);
	const [near, setNear] = useState<InReach>();
	const [news, setNews] = useState<GameNews>();
	const [inOffice, setInOffice] = useState(() => office && opensOffice());
	const [walking, setWalking] = useState(inOffice);
	const [walked, setWalked] = useState(() => readCrewPref(WALKED) !== null);
	const [notice, setNotice] = useState<"walkHint" | "failed">();
	const [smallTalk, setSmallTalk] = useState<{ who: SmallTalker; line: SmallTalk }>();
	const [hovered, setHovered] = useState<{ pick: RoomPick; x: number; y: number }>();
	const [hint, setHint] = useState(() => readCrewPref(HINT_SEEN) === null);
	const light = useSyncExternalStore(subscribeTheme, isLight);
	const bubbles = useBubbles(jobId, messages);

	useEffect(() => {
		// How to walk stays there until you do.
		if (!notice || (notice === "walkHint" && !walked)) return;
		const timer = window.setTimeout(() => setNotice(undefined), NOTICE_MS);
		return () => window.clearTimeout(timer);
	}, [notice, walked]);
	useEffect(() => {
		if (!smallTalk) return;
		const timer = window.setTimeout(() => setSmallTalk(undefined), SMALL_TALK_MS);
		return () => window.clearTimeout(timer);
	}, [smallTalk]);

	useEffect(() => {
		if (!news) return;
		const timer = window.setTimeout(() => setNews(undefined), NEWS_MS);
		return () => window.clearTimeout(timer);
	}, [news]);

	const forgetHint = useCallback(() => {
		setHint(false);
		writeCrewPref(HINT_SEEN, "1");
	}, []);

	useEffect(() => {
		if (view.selectedId) forgetHint();
	}, [forgetHint, view.selectedId]);

	/** Stands each tag over its member, the nearest first, lifting one that would cover another. */
	const placeTags = useCallback((stage: StudioStage) => {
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
			for (const over of [element, bubbleRefs.current.get(id)]) if (over) over.style.visibility = seen ? "" : "hidden";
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
		const meter = aimRef.current;
		if (meter) {
			const aim = stage.walk?.aim;
			meter.style.visibility = aim === undefined ? "hidden" : "";
			meter.style.setProperty("--aim", String(aim ?? 0));
		}
		const spoken = talkRef.current;
		if (!spoken) return;
		const point = stage.tagPoint(spoken.dataset.studioSmallTalk ?? "");
		spoken.style.visibility = point ? "" : "hidden";
		if (point) spoken.style.transform = `translate(${Math.round(point.x - 26)}px, ${Math.round(point.y)}px) translateY(-100%)`;
	}, []);

	const changeRoom = (toOffice: boolean) => {
		setInOffice(toOffice);
		setWalking(toOffice);
		setNear(undefined);
		onVantage?.(toOffice ? "inside" : undefined);
	};

	const { time, sound } = settings;
	const shown = useMemo(() => ({
		...view,
		light,
		sound,
		game: { title: t("studio.game.title"), start: t("studio.game.start"), points: (points: number) => t("studio.game.points", { points }) },
		...(time === "clock" ? {} : { hour: OFFICE_HOURS[time] }),
	}), [light, sound, t, time, view]);
	const { noRoom, loading } = useStudioStage({
		hostRef,
		stageRef,
		office: inOffice,
		view: shown,
		events: {
			onPick,
			onHover: (picked, { x, y }) => setHovered(picked ? { pick: picked, x, y } : undefined),
			onMoved: () => {
				if (!walking) forgetHint();
				else if (!walked) {
					setWalked(true);
					writeCrewPref(WALKED, "1");
				}
			},
			onDrawn: placeTags,
			onWalking: (on) => {
				setWalking(on);
				setSmallTalk(undefined);
				setNotice(on && !walked ? "walkHint" : undefined);
				onVantage?.(on ? "inside" : "above");
				// The keys are your legs from the first moment, whatever was clicked to get here.
				if (on && !isEditableElement(document.activeElement)) roomRef.current?.focus({ preventScroll: true });
			},
			onSmallTalk: (who, line) => setSmallTalk({ who, line }),
			onNear: setNear,
			onUse,
			onGame: setNews,
		},
		onNoOffice: () => {
			changeRoom(false);
			setNotice("failed");
		},
	});

	useLayoutEffect(() => {
		sizes.current.clear();
		if (stageRef.current) placeTags(stageRef.current);
	}, [bubbles, placeTags, smallTalk, stageRef, tags]);

	if (noRoom) {
		return <p role="status" className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-muted-foreground">{t("studio.noRoom")}</p>;
	}

	const useOf = (thing: InReach): string => {
		if (thing.kind === "member") return t("studio.use.member", { name: tags.find(({ memberId }) => memberId === thing.id)?.name ?? "" });
		const { id } = thing;
		return id === "board" || id === "plan" || id === "changes" ? view.words.point[id] : t(`studio.use.${id}`);
	};
	const newsLine = !news ? undefined : typeof news === "string" ? t(`studio.game.${news}`) : t("studio.game.streak", { number: news.inARow });
	const pointedAt = hovered && hovered.pick.kind !== "member" ? view.words.point[hovered.pick.kind] : undefined;
	return (
		<div ref={roomRef} tabIndex={-1} className="studio-room absolute inset-0 overflow-hidden outline-none" data-testid="studio-room">
			<div ref={hostRef} className="absolute inset-0" data-testid="studio-room-view" />
			<div className={cn("pointer-events-none absolute inset-0 overflow-hidden", loading !== undefined && "invisible")}>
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
				{smallTalk ? <div ref={talkRef} className="studio-bubble" aria-hidden="true" data-studio-small-talk={smallTalk.who}>{t(`studio.smallTalk.${smallTalk.line}`)}</div> : null}
				{hovered && pointedAt ? <div className="studio-point" style={{ transform: `translate(${hovered.x + 14}px, ${hovered.y + 16}px)` }}>{pointedAt}</div> : null}
			</div>
			{walking ? null : (
				<div className="studio-view-buttons" role="group" aria-label={t("studio.view.controls")}>
					<StudioIconAction size="icon" side="left" label={t("map.zoom.in")} onClick={() => stageRef.current?.zoom(0.72)}><Plus className="size-icon-md" aria-hidden="true" /></StudioIconAction>
					<StudioIconAction size="icon" side="left" label={t("map.zoom.out")} onClick={() => stageRef.current?.zoom(1.38)}><Minus className="size-icon-md" aria-hidden="true" /></StudioIconAction>
					<StudioIconAction size="icon" side="left" label={t("studio.view.turnLeft")} onClick={() => stageRef.current?.turn(-0.6)}><RotateCcw className="size-icon-md" aria-hidden="true" /></StudioIconAction>
					<StudioIconAction size="icon" side="left" label={t("studio.view.turnRight")} onClick={() => stageRef.current?.turn(0.6)}><RotateCw className="size-icon-md" aria-hidden="true" /></StudioIconAction>
					<StudioIconAction size="icon" side="left" label={t("studio.view.whole")} onClick={onWholeRoom}><Maximize2 className="size-icon-md" aria-hidden="true" /></StudioIconAction>
				</div>
			)}
			{office ? (
				<OfficeControls
					office={inOffice}
					ready={loading === undefined}
					walking={walking}
					settings={settings}
					onWalk={(on) => (on ? stageRef.current?.walk?.start() : stageRef.current?.walk?.stop())}
					onOffice={(on) => {
						rememberOffice(on);
						setNotice(undefined);
						changeRoom(on);
					}}
				/>
			) : null}
			{loading === undefined ? null : (
				<div className="studio-opening" role="progressbar" aria-label={t("studio.office.opening")} aria-valuenow={Math.round(loading * 100)}>
					<p>{t("studio.office.opening")}</p>
					<div><i style={{ transform: `scaleX(${loading})` }} /></div>
				</div>
			)}
			{near?.kind === "play" && near.id === "lookOn" ? <div className="studio-scope" aria-hidden="true" /> : null}
			<div className="studio-low">
				{newsLine ? <p role="status" className="studio-hint font-medium text-foreground">{newsLine}</p> : null}
				{notice ? <p role="status" className="studio-hint">{t(`studio.office.${notice}`)}</p> : hint && !walking && loading === undefined ? <p className="studio-hint" data-testid="studio-view-hint">{view.words.hint}</p> : null}
				{near?.kind === "play" && near.id === "throw" ? <div ref={aimRef} className="studio-aim" aria-hidden="true"><i /></div> : null}
				{near && walking ? (
					<Pressable
						className="studio-use text-sm"
						tabIndex={-1}
						data-testid="studio-use"
						data-studio-use={near.id}
						onMouseDown={(event) => event.preventDefault()}
						onPointerDown={() => stageRef.current?.walk?.use(true)}
						onPointerUp={() => stageRef.current?.walk?.use(false)}
					>
						<ShortcutCaps keys={["E"]} />
						<span>{useOf(near)}</span>
					</Pressable>
				) : null}
			</div>
		</div>
	);
}
