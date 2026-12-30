// Fork addition (Crew). What the Studio asks of whatever draws its room: the
// simple room (room3d) and the office (office) both answer to this.
import type { InReach, OfficeApp } from "../../lib/studio/office-things";
import type { RoomModel } from "../../lib/studio/room-model";
import type { RoomPick } from "./room3d/room";
import type { RoomWords } from "./room3d/screens";

export interface RoomView {
	members: ReadonlyArray<{ id: string; name: string; look: string }>;
	model: RoomModel;
	words: RoomWords;
	light: boolean;
	selectedId?: string;
	/** What each member is doing, in the words of their name tag. */
	doing?: ReadonlyMap<string, string>;
	/** The crew session on screen: finishing it while you watch is celebrated. */
	job?: { id: string; title: string; done: boolean };
	/** The hour shown outside; your own clock's when left out. */
	hour?: number;
	/** Parts of the app that open from their place in the office. */
	apps?: readonly OfficeApp[];
	/** Someone among the members who is you. */
	youId?: string;
	/** Whether the office makes sound; it does when left out. */
	sound?: boolean;
	/** What the arcade game says. */
	game?: { title: string; start: string; points: (points: number) => string };
}

/** How a throw at the hoop went. */
export type GameNews = "in" | "far" | "miss" | { inARow: number };

/** What the office's helpers and its cat may say. The crew only ever says what it wrote. */
export const SMALL_TALK = {
	concierge: ["welcome", "mindTheRobot"],
	barista: ["freshPot", "oatOrRegular"],
	gardener: ["littleOne", "drinkUp"],
	dj: ["nextSong"],
	cat: ["meow"],
} as const;
export type SmallTalker = keyof typeof SMALL_TALK;
export type SmallTalk = (typeof SMALL_TALK)[SmallTalker][number];

/** In the office, or looking at it from above. */
export type Vantage = "inside" | "above";

export interface StageEvents {
	onPick: (pick: RoomPick) => void;
	onHover: (pick: RoomPick | null, at: { x: number; y: number }) => void;
	/** The user moved the view themselves. */
	onMoved: () => void;
	/** A frame was drawn: whatever stands over the scene can follow it. */
	onDrawn: (stage: StudioStage) => void;
	/** How much has arrived, from 0 to 1; at 1 the room is there. */
	onLoading?: (share: number) => void;
	/** The room could not be opened. */
	onFailed?: (reason: unknown) => void;
	onWalking?: (walking: boolean) => void;
	onSmallTalk?: (who: SmallTalker, line: SmallTalk) => void;
	/** What you could use where you stand has changed. */
	onNear?: (near: InReach | undefined) => void;
	/** You used something the page has to answer to. */
	onUse?: (used: InReach) => void;
	onGame?: (news: GameNews) => void;
}

/** Being inside, in your own shoes, as the office opens; stopping is looking at it from above. */
export interface StudioWalk {
	readonly on: boolean;
	start(): void;
	stop(): void;
	/** A key by its place on the keyboard (KeyboardEvent.code). True when it is one that walks. */
	key(code: string, down: boolean): boolean;
	/** Lets go of every key. */
	rest(): void;
	/** Uses what is near, with the key going down and up again. */
	use(down: boolean): void;
	/** Steps back from a game or the telescope; false when there was nothing to step back from. */
	leave(): boolean;
	/** How far the throwing meter is, from 0 to 1, while you aim. */
	readonly aim: number | undefined;
}

export interface StudioStage {
	show(view: RoomView): void;
	turn(angle: number): void;
	tilt(angle: number): void;
	zoom(factor: number): void;
	/** Shows the whole room. */
	home(seconds?: number): void;
	focus(memberId: string): void;
	lookAt(place: Exclude<RoomPick["kind"], "member">): void;
	/** How far the camera is from what it looks at, in metres. */
	readonly distance: number;
	/** Where someone's name tag or speech bubble stands, in the host's pixels; undefined when they are not to be seen. */
	tagPoint(id: string): { x: number; y: number } | undefined;
	/** Only where the room can be walked. */
	readonly walk?: StudioWalk;
	dispose(): void;
}
