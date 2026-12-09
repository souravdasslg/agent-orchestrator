// Fork addition (Crew). The floor's speech bubbles: a room post's opening
// words for as long as Floor-Work shows its Builder's post, the moments'
// fixed words when their boards say them, one bubble per member, over a tag
// or beside it as the boards set them, cut to the boards' widest bubble.
import { beforeAll, describe, expect, it, vi } from "vitest";
import en from "../../i18n/en.json";
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import { BOARD_CREW, darkModeJob, exportCsvRunning, exportCsvShipped, floorJob } from "../../test/studio-fixtures";
import art from "./floor-art.json";
import {
	type Bubble, bubbleAt, bubbleSpot, bubblesNow, bubbleWakeAt, fitBubble, goneAt, momentBubbles, planWaitingBubble, popsAt, postBubbles, postStyle, tagWidth,
} from "./floor-bubbles";
import { direct } from "./floor-director";
import boards from "./floor-boards.json";
import { deskSeat, layoutFloor } from "./floor-layout";
import { buildFloor } from "./floor-model";
import { play } from "./floor-player";

/** Type measured at 5 board px a character, so what fits is plain to see. */
const CHAR_PX = 5;
beforeAll(() => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ font: "", measureText: (text: string) => ({ width: text.length * CHAR_PX }) } as unknown as CanvasRenderingContext2D);
});

const message = (memberId: string, text: string, kind: CrewRoomMessage["kind"] = "post", sequence = 1): CrewRoomMessage => ({
	id: `m${sequence}`, jobId: "dark-mode", sequence, createdAt: "2026-12-08T10:00:00.000Z", author: { kind: "member", memberId }, kind, text, mentions: [],
});

function playback(before: CrewJob[], after: CrewJob[]) {
	const previous = buildFloor(before, BOARD_CREW);
	const next = buildFloor(after, BOARD_CREW, previous);
	const shown = layoutFloor(previous);
	return play(direct({ previous, next, shown, jobs: after, messages: [], still: false }), shown, layoutFloor(next, shown));
}

describe("the floor's speech bubbles", () => {
	it("pops a room post as Floor-Work pops its Builder's: at once, full size in 3% of its 8-s loop, gone 44% after", () => {
		const post: Bubble = { memberId: "builder", says: { post: "Theme switch is in" }, at: 1000 };
		expect(popsAt(post)).toBe(1000);
		// 1.5% of 8 s in, a little over full size; 3% in, full size (each from 0.01% before the pop's percent); faded by 54% from 10%.
		const { seconds, pop } = art.bubbles.post.above;
		const peak = pop.keyframes.find((frame) => frame.transform === "scale(1.06)")!.offset * seconds;
		const settled = pop.keyframes.find((frame) => frame.transform === "scale(1)")!.offset * seconds;
		expect(peak).toBeCloseTo(0.0151 * 8, 4);
		expect(settled).toBeCloseTo(0.0301 * 8, 4);
		expect(bubbleAt(post, 1000 + peak * 1000, false)).toEqual({ opacity: 1, scale: "scale(1.06, 1.06)" });
		expect(bubbleAt(post, 1000 + settled * 1000, false)).toEqual({ opacity: 1, scale: "scale(1, 1)" });
		expect(goneAt(post) - post.at).toBeCloseTo(0.4401 * 8 * 1000, 6);
		expect(bubbleAt(post, goneAt(post), false).opacity).toBe(0);
		// Over a tag or beside it, a post pops the same (the boards' loops differ only before it).
		const from = (frames: typeof pop.keyframes) => frames.filter((frame) => frame.offset >= 0 && frame.offset <= 1);
		expect(from(art.bubbles.post.side.pop.keyframes)).toEqual(from(pop.keyframes));
		expect(art.bubbles.post.side.seconds).toBe(seconds);
	});

	it("shows a bubble without its pop under reduced motion", () => {
		const post: Bubble = { memberId: "qa", says: { post: "On it next" }, at: 0 };
		expect(bubbleAt(post, 30, true)).toEqual({ opacity: 1, scale: "scale(1)" });
		expect(bubbleAt(post, goneAt(post), true).opacity).toBe(0);
	});

	it("says the moments' fixed words when their boards do, from the moment's start", () => {
		// Your Yes: 3% of its 11-s loop after the Captain arrives, 10 px right of the tag's middle, 26 px over it.
		const bell: Bubble = { memberId: "captain", says: { moment: "bell" }, at: 0 };
		// (The board writes its percents to 0.01%, so to within a millisecond or two.)
		expect(Math.abs(popsAt(bell) - 0.03 * 11000)).toBeLessThan(2);
		expect(art.bubbles.moments.bell).toMatchObject({ text: "Plan ready for your yes", dx: 10, dy: -26 });
		expect(bubbleAt(bell, 200, false).opacity).toBe(0);
		expect(bubbleAt(bell, 3000, false)).toEqual({ opacity: 1, scale: "scale(1, 1)" });
		// Edge-Kickoff-Row2: half a percent of its 20-s loop after your yes; Edge-Back: half a percent of 18 s after the ship.
		expect(popsAt({ memberId: "captain", says: { moment: "kickoff" }, at: 0 })).toBeCloseTo(0.0049 * 20000, 1);
		expect(popsAt({ memberId: "captain", says: { moment: "shipped" }, at: 0 })).toBeCloseTo(0.0049 * 18000, 1);
		// Kickoff's span hides it at 1.4 s, before its pop has faded.
		expect(bubbleAt({ memberId: "captain", says: { moment: "kickoff" }, at: 0 }, 1500, false).opacity).toBe(0);
		// The words, in English, are the boards'.
		expect([en["studio.say.planReady"], en["studio.say.kickoff"], en["studio.say.shipped"]]).toEqual(Object.values(art.bubbles.moments).map(({ text }) => text));
	});

	it("keeps one bubble per member, the newest one up", () => {
		const older: Bubble = { memberId: "builder", says: { post: "Opening frame" }, at: 0 };
		const newer: Bubble = { memberId: "builder", says: { post: "Theme switch is in" }, at: 1000 };
		const qa: Bubble = { memberId: "qa", says: { post: "On it next" }, at: 500 };
		expect(bubblesNow([older, newer, qa], 600, false).map(({ says }) => says)).toEqual([{ post: "Opening frame" }, { post: "On it next" }]);
		expect(bubblesNow([older, newer, qa], 1300, false).map(({ says }) => says)).toEqual([{ post: "Theme switch is in" }, { post: "On it next" }]);
		// A moment's words due later don't hide a post until they pop.
		const bell: Bubble = { memberId: "builder", says: { moment: "bell" }, at: 1000 };
		expect(bubblesNow([older, bell], 1100, false).map(({ says }) => says)).toEqual([{ post: "Opening frame" }]);
		expect(bubblesNow([older, bell], 1500, false).map(({ says }) => says)).toEqual([{ moment: "bell" }]);
	});

	it("takes a member's posts and handoffs, their first line; not the plan, nor anyone else's", () => {
		const messages = [
			message("builder", "Theme switch is in.\nQA, you're next."),
			message("qa", "On it", "handoff", 2),
			message("captain", "Here's the plan:\n\n1. One", "plan", 3),
			{ ...message("x", "You approved the plan", "approval", 4), author: { kind: "user" } } as CrewRoomMessage,
		];
		expect(postBubbles(messages, 5)).toEqual([
			{ memberId: "builder", says: { post: "Theme switch is in." }, at: 5 },
			{ memberId: "qa", says: { post: "On it" }, at: 5 },
		]);
	});

	it("has the plan's carrier say it's ready as the bell's moment starts, and the Captain at your yes and the ship", () => {
		const planning = [floorJob("export-csv", "planning", 2, { captain: "working", pm: "working" }), darkModeJob()];
		const waiting = [floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", pm: "done" }, { plan: { summary: "", steps: ["One"] } }), darkModeJob()];
		const yes = playback(planning, waiting);
		const bell = yes.timeline.find(({ action }) => action.kind === "bell")!;
		expect(momentBubbles(yes, 100, "captain")).toEqual([{ memberId: "captain", says: { moment: "bell" }, at: 100 + bell.start * 1000 }]);
		const shipped = playback([darkModeJob(), exportCsvRunning], [darkModeJob(), exportCsvShipped]);
		expect(momentBubbles(shipped, 0, "captain")).toContainEqual({ memberId: "captain", says: { moment: "shipped" }, at: 0 });
	});

	it("sets a post beside the tag where tags stack (an island's desks, the sofa), else over it", () => {
		expect(postStyle({ kind: "island", jobId: "j", slot: 0, desk: 1 }, deskSeat(0, 1), "sit")).toBe("side");
		// Still seated in the meeting room on the way to their desk: over the tag.
		expect(postStyle({ kind: "island", jobId: "j", slot: 0, desk: 1 }, [11.2, 5.3], "sit")).toBe("above");
		expect(postStyle({ kind: "island", jobId: "j", slot: 0, desk: "head" }, [1.7, 4.05], "sit")).toBe("above");
		expect(postStyle({ kind: "lounge", jobId: "j" }, [boards.lounge.own.reviewer[0], boards.lounge.own.reviewer[1]], "sit")).toBe("side");
		expect(postStyle({ kind: "island", jobId: "j", slot: 0, desk: 1 }, [9.6, 3], "stand")).toBe("above");
		expect(postStyle({ kind: "yourDesk", jobId: "j" }, [10.3, 6.95], "stand")).toBe("above");
	});

	it("sets a bubble beside a tag where the boards' say() does, from how wide they take the tag", () => {
		expect(art.bubbles.side.length).toBeGreaterThan(5);
		for (const { name, pen, sub, tag, left, top } of art.bubbles.side) {
			expect(bubbleSpot("side", { post: "" }, [tag[0], tag[1]], { name, pen, sub: sub ?? undefined })).toMatchObject({ left, top, lead: "translateY(-50%)" });
		}
		expect(tagWidth("QA", false, "Next")).toBeCloseTo(83.4, 6);
		// Over a tag: the moment's own offset, the boards' bubble lead.
		expect(bubbleSpot("above", { moment: "bell" }, [700, 500], { name: "Captain", pen: false })).toEqual({ left: 710, top: 474, lead: "translate(-14px, calc(-100% + 0px))" });
		expect(bubbleSpot("above", { post: "x" }, [700, 500], { name: "Builder", pen: true })).toMatchObject({ left: 706, top: 474 });
	});

	it("cuts words to the widest bubble the boards draw in that style", () => {
		const widest = Math.max(...art.bubbles.words.above.map((words) => words.length)) * CHAR_PX;
		expect(fitBubble("Plan ready for your yes", "above")).toBe("Plan ready for your yes");
		const long = "Dark theme added under View, Theme. Commit 3f2a91c on crew/dark-mode.";
		const cut = fitBubble(long, "above");
		expect(cut.endsWith("…")).toBe(true);
		expect(cut.length * CHAR_PX).toBeLessThanOrEqual(widest);
		expect((cut.length + 1) * CHAR_PX).toBeGreaterThan(widest);
	});

	it("under reduced motion, has whoever brought a waiting plan say it's ready, as Your Yes's still frame does", () => {
		expect(planWaitingBubble([], "captain")).toEqual([{ memberId: "captain", says: { moment: "bell" }, opacity: 1, scale: "scale(1)" }]);
		const post = { memberId: "captain", says: { post: "Hi" }, opacity: 1, scale: "scale(1)" };
		expect(planWaitingBubble([post], "captain")).toEqual([post]);
		expect(planWaitingBubble([], undefined)).toEqual([]);
	});

	it("asks for animation frames only while a bubble is popping or fading, sleeping across the hold", () => {
		const post: Bubble = { memberId: "builder", says: { post: "Theme switch is in" }, at: 1000 };
		// Popping in (0–241 ms): animation frames.
		expect(bubbleWakeAt([post], 1000, false)).toBe("frame");
		expect(bubbleWakeAt([post], 1150, false)).toBe("frame");
		// Holding steady (241–3361 ms): sleeps until fade-out begins.
		const wake = bubbleWakeAt([post], 1500, false);
		expect(typeof wake).toBe("number");
		expect(wake as number).toBeCloseTo(1000 + 0.954556 * art.bubbles.post.above.seconds * 1000, 1);
		// Fading out (3361–3521 ms): animation frames again; gone: undefined.
		expect(bubbleWakeAt([post], (wake as number) + 10, false)).toBe("frame");
		expect(bubbleWakeAt([post], goneAt(post), false)).toBeUndefined();
		// A moment bubble due later sleeps until popsAt.
		const bell: Bubble = { memberId: "captain", says: { moment: "bell" }, at: 1000 };
		expect(bubbleWakeAt([bell], 1050, false)).toBe(popsAt(bell));
		// Under reduced motion, never asks for animation frames.
		expect(bubbleWakeAt([post], 1050, true)).toBe(goneAt(post));
	});
});
