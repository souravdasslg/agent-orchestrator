// Fork addition (Crew). Everyone in the office. The crew is where the session
// puts them and does what it has them do; whoever is not called in spends time
// around the place. The helpers and you live here too.
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { AoError } from "../../../../../../packages/shared/telemetry/ao-error";
import type { CrewMark } from "../../../lib/crew/crew-next-step";
import { CREW_HATS, type Hat, parseCrewLook } from "../../../lib/crew/crew-looks";
import { DANCE_SPOTS, DESTINATIONS, HELPER_ROUNDS, HELPERS, type Helper, loungePastime, type OfficePlace, officePlace, type Pastime, PASTIMES } from "../../../lib/studio/office-plan";
import { memberColors } from "../../../lib/studio/room-colors";
import { leaveFrom, whereYouArrive } from "../../../lib/studio/your-place";
import type { RoomPerson, RoomPose } from "../../../lib/studio/room-model";
import { type RoomView, SMALL_TALK, type SmallTalk, type StageEvents } from "../studio-stage";
import type { Mood } from "./face";
import type { OfficeFiles } from "./files";
import { type ClipName, type Clips, loadClips, makeFootShadow, type Manner, type Office, OfficePerson } from "./person";

const HAT_MANNERS: Readonly<Record<Hat, Manner>> = {
	cap: { light: false, gait: "m_walk_cool_01" },
	bun: { light: true, gait: "f_walk_neutral" },
	goggles: { light: false, gait: "m_walk_neutral" },
	wizard: { light: false, gait: "m_walk_slow_01" },
	hood: { light: true, gait: "f_walk_self-assured" },
	beret: { light: true, gait: "f_walk_cool_01" },
};
const HELPER_MANNERS: Readonly<Record<Helper, Manner>> = {
	barista: { light: true, gait: "f_walk_neutral" },
	concierge: { light: false, gait: "m_walk_neutral" },
	gardener: { light: false, gait: "m_walk_stroll_01" },
	dj: { light: true, gait: "f_walk_cool_01" },
};
const YOUR_MANNER: Manner = { light: false, gait: "m_walk_neutral" };
const YOUR_COLOR = "#4f86f0";

const MOODS: Readonly<Record<CrewMark, Mood>> = { working: "focus", waiting: "ask", done: "happy", failed: "worried", paused: "sleepy", next: "calm", idle: "calm", off: "calm" };
const DANCES: Readonly<Record<"light" | "heavy", readonly ClipName[]>> = { light: ["f_dancing_cool", "f_dancing_affective", "f_dancing_silly"], heavy: ["m_dancing_cool", "m_dancing_neutral", "m_dancing_silly"] };

const PARTY_SECONDS = 32;
/** How long someone who is not called in stays anywhere, in seconds. */
const STAY = { least: 45, more: 75 };
const ROUND = { least: 14, more: 16 };
const EARSHOT = 5;
const TALK_GAP = { least: 14, more: 16 };
/** How far someone who needs you lets you walk before they come after you. */
const LEASH = 2.6;

const anyOf = <Item>(items: readonly Item[]): Item => items[Math.floor(Math.random() * items.length)];
const between = ({ least, more }: { least: number; more: number }) => least + Math.random() * more;
const samePlace = (a: OfficePlace, b: OfficePlace) => a.at[0] === b.at[0] && a.at[1] === b.at[1];

interface Actor {
	person: OfficePerson;
	look: string;
	/** What the session has them do. */
	role: Pick<RoomPerson, "mark" | "pose"> & { spotId: string };
	place: OfficePlace;
	pastime?: Pastime;
	/** When someone who is not called in goes somewhere else. */
	movesOn: number;
	followed: number;
}

export class OfficeCrew {
	readonly object = new THREE.Group();
	readonly you: OfficePerson;
	/** While you are on foot the helpers have a word for you. */
	withYou = false;
	/** Someone in the view who is you: they have your body, not one of their own. */
	youId: string | undefined;
	private readonly actors = new Map<string, Actor>();
	private readonly helpers = new Map<Helper, { person: OfficePerson; next: number; place: OfficePlace }>();
	private readonly footShadow = makeFootShadow();
	private partyUntil = 0;
	private now = 0;
	private nextTalk = 0;
	private welcomed = false;

	private constructor(private readonly office: Office, private readonly models: ReadonlyMap<Hat | Helper | "you", THREE.Object3D>, private readonly clips: Clips, private readonly events: Pick<StageEvents, "onSmallTalk">) {
		this.you = this.make("you", YOUR_MANNER);
		this.you.wear(YOUR_COLOR);
		this.you.place(whereYouArrive());
		this.you.play(this.you.idle);
		for (const helper of HELPERS) {
			const [{ place, pastime }] = HELPER_ROUNDS[helper];
			const person = this.make(helper, HELPER_MANNERS[helper]);
			person.place(place);
			person.face.mood = "happy";
			this.spend(person, place, pastime);
			this.helpers.set(helper, { person, place, next: between(ROUND) });
		}
	}

	static async open(files: OfficeFiles, office: Office, events: Pick<StageEvents, "onSmallTalk">): Promise<OfficeCrew> {
		const names = [...CREW_HATS, ...HELPERS, "you"] as const;
		const [clips, ...models] = await Promise.all([loadClips(files), ...names.map(async (name) => [name, (await files.model(`people/${name}`)).scene] as const)]);
		return new OfficeCrew(office, new Map(models), clips, events);
	}

	private make(body: Hat | Helper | "you", manner: Manner): OfficePerson {
		const model = this.models.get(body);
		if (!model) throw new AoError("STUDIO_OFFICE_BODY_MISSING", `Nobody looks like ${body}`);
		const person = new OfficePerson(clone(model), this.clips, manner, this.footShadow, this.office);
		this.object.add(person.root);
		return person;
	}

	personOf(id: string): OfficePerson | undefined {
		if (id === this.youId) return this.you;
		return this.actors.get(id)?.person ?? this.helpers.get(id as Helper)?.person;
	}

	members(): IterableIterator<[string, Actor]> {
		return this.actors.entries();
	}

	/** Whether they are at a place where they work, and working. */
	atWork(memberId: string): boolean {
		const actor = this.actors.get(memberId);
		return Boolean(actor && !actor.person.walking && actor.person.seated && actor.role.mark === "working");
	}

	get celebrating(): boolean {
		return this.now < this.partyUntil;
	}

	/** Anyone on their feet and on the way. */
	get someoneWalks(): boolean {
		return [...this.office.people].some((person) => person.walking);
	}

	show({ members, model, youId }: RoomView): void {
		const first = this.actors.size === 0;
		const placed = new Map(model.people.map((person) => [person.memberId, person]));
		for (const [id, { person }] of [...this.actors]) {
			if (placed.get(id)?.spot && id !== youId) continue;
			person.dispose();
			this.actors.delete(id);
		}
		for (const { id, look } of members) {
			const next = placed.get(id);
			if (!next?.spot || id === youId) continue;
			const role = { mark: next.mark, pose: next.pose, spotId: next.spot.id };
			const before = this.actors.get(id);
			if (before && before.look === look) {
				const unchanged = before.role.mark === role.mark && before.role.pose === role.pose && before.role.spotId === role.spotId;
				before.role = role;
				if (!unchanged && !this.celebrating) this.send(before);
				continue;
			}
			const { hat } = parseCrewLook(look);
			const person = this.make(hat, HAT_MANNERS[hat]);
			person.wear(memberColors(look).shirt);
			const place = officePlace(role.spotId);
			const actor: Actor = { person, look, role, place, movesOn: 0, followed: 0 };
			// New clothes, or a room that has just come on screen: nobody walks in for that.
			if (before || first) person.place(before ? { at: [before.person.at.x, before.person.at.z], facing: before.person.facing } : place);
			else person.place(DESTINATIONS.lift);
			before?.person.dispose();
			this.actors.set(id, actor);
			this.send(actor);
		}
	}

	/** A helper has a word for you. */
	greet(helper: Helper): void {
		const person = this.helpers.get(helper)?.person;
		if (!person) return;
		person.faceTo(this.you.at);
		this.talk(helper, person, anyOf(SMALL_TALK[helper].filter((each) => each !== "welcome")));
	}

	private talk(helper: Helper, person: OfficePerson, line: SmallTalk): void {
		this.nextTalk = this.now + between(TALK_GAP);
		person.attention = this.you;
		person.speak(1.8);
		this.events.onSmallTalk?.(helper, line);
	}

	/** Everyone who worked on it dances, then goes back to where the session has them. */
	celebrate(): void {
		if (this.office.still) return;
		this.partyUntil = this.now + PARTY_SECONDS;
		let spot = 0;
		for (const actor of this.actors.values()) {
			if (actor.role.mark === "off" || spot >= DANCE_SPOTS.length) continue;
			const place = DANCE_SPOTS[spot];
			spot += 1;
			const { person } = actor;
			this.free(actor, place);
			person.face.mood = anyOf(["love", "happy", "proud"]);
			person.go(place.at, () => {
				person.turn(place.facing);
				person.play(anyOf(DANCES[person.idle.startsWith("f_") ? "light" : "heavy"]));
			}, { running: true });
		}
	}

	private free(actor: Actor, place: OfficePlace): void {
		actor.place = place;
		actor.pastime = undefined;
		actor.person.typing = false;
		actor.person.attention = undefined;
	}

	private send(actor: Actor): void {
		const { role, person } = actor;
		const pastime = role.mark === "off" ? loungePastime(role.spotId) : undefined;
		const place = this.comesToYou(actor) ? this.besideYou(actor) : officePlace(role.spotId);
		const there = samePlace(place, { at: [person.at.x, person.at.z], facing: 0 });
		this.free(actor, place);
		person.face.mood = role.pose === "rest" ? "sleepy" : MOODS[role.mark];
		actor.movesOn = this.now + between(STAY);
		const settle = () => {
			if (pastime) this.spend(person, place, pastime);
			else this.act(actor, place, role.pose);
		};
		if (pastime) actor.pastime = pastime;
		if (there) settle();
		else person.go(place.at, settle);
	}

	/** At their place in the session, doing what it says. */
	private act({ person, role }: Actor, place: OfficePlace, pose: RoomPose): void {
		if (place.seat) {
			const atTable = pose === "type" || pose === "read" || (pose === "ask" && role.spotId.startsWith("desk"));
			person.sit(place, atTable ? person.sittingAtTable : pose === "rest" ? person.relaxing : person.sitting);
			person.typing = pose === "type";
			return;
		}
		person.turn(place.facing);
		if (pose === "present") person.play("m_gestic_presentation_left_01");
		else person.play(person.idle);
		if (pose !== "ask") return;
		if (this.comesToYou({ role })) person.faceTo(this.you.at);
		person.attention = this.you;
		person.play("m_wave_01");
	}

	/** Whoever has a question and is free to walk brings it to you. */
	private comesToYou({ role }: Pick<Actor, "role">): boolean {
		return role.pose === "ask" && !role.spotId.startsWith("desk");
	}

	private besideYou({ role }: Actor): OfficePlace {
		const { at, facing } = this.you;
		const angle = facing + 0.75 + ((role.spotId.charCodeAt(role.spotId.length - 1) % 3) - 1) * 0.6;
		return { at: this.office.paths.freeNear([at.x + Math.sin(angle) * 1.4, at.z + Math.cos(angle) * 1.4]), facing: angle + Math.PI };
	}

	private spend(person: OfficePerson, place: OfficePlace, pastime: Pastime): void {
		if (place.seat) {
			person.sit(place, pastime === "relax" ? person.relaxing : person.sitting);
			return;
		}
		person.turn(place.facing);
		person.play(pastime === "tinker" ? "m_work_mid" : pastime === "phone" ? "m_cell_phone_textmessage" : person.idle);
	}

	update(seconds: number, now: number): void {
		const before = this.celebrating;
		this.now = now;
		if (before && !this.celebrating) for (const actor of this.actors.values()) if (actor.role.mark !== "off") this.send(actor);
		if (!this.office.still) {
			for (const actor of this.actors.values()) {
				this.wander(actor);
				this.stayClose(actor);
			}
			this.makeRounds();
			this.chat();
		}
		for (const person of this.office.people) person.update(seconds, now);
	}

	/** Whoever is not called in changes places once in a while. */
	private wander(actor: Actor): void {
		if (!actor.pastime || actor.person.walking || this.now < actor.movesOn) return;
		const taken = [...this.actors.values()].map(({ place }) => place);
		const free = PASTIMES.filter(({ place }) => !taken.some((other) => samePlace(other, place)));
		actor.movesOn = this.now + between(STAY);
		if (free.length === 0) return;
		const { place, pastime } = anyOf(free);
		actor.place = place;
		actor.pastime = pastime;
		actor.person.face.mood = anyOf(["calm", "happy", "calm"]);
		actor.person.go(place.at, () => this.spend(actor.person, place, pastime));
	}

	/** They find you wherever you walk to. */
	private stayClose(actor: Actor): void {
		if (!this.comesToYou(actor) || this.celebrating) return;
		const { person } = actor;
		const away = person.at.distanceTo(this.you.at);
		if (person.walking || this.now < actor.followed || away < LEASH) return;
		actor.followed = this.now + 2.2;
		actor.place = this.besideYou(actor);
		person.go(actor.place.at, () => this.act(actor, actor.place, "ask"), { running: away > 9 });
	}

	private makeRounds(): void {
		for (const [helper, state] of this.helpers) {
			if (this.now < state.next || state.person.walking) continue;
			state.next = this.now + between(ROUND);
			const { place, pastime } = anyOf(HELPER_ROUNDS[helper]);
			const { person } = state;
			if (helper === "dj") {
				person.play(this.celebrating ? "m_dancing_cool" : person.idle);
				person.face.mood = this.celebrating ? "love" : "calm";
				if (samePlace(place, state.place)) continue;
			}
			state.place = place;
			person.attention = undefined;
			if (samePlace(place, { at: [person.at.x, person.at.z], facing: 0 })) this.spend(person, place, pastime);
			else person.go(place.at, () => this.spend(person, place, pastime));
		}
	}

	/** A helper you walk past may say something. The crew never makes anything up. */
	private chat(): void {
		if (!this.withYou || this.now < this.nextTalk) return;
		const near = [...this.helpers].filter(([, { person }]) => person.at.distanceTo(this.you.at) < EARSHOT);
		if (near.length === 0) return;
		const greeting = !this.welcomed && near.find(([helper]) => helper === "concierge");
		const [helper, { person }] = greeting || anyOf(near);
		const line = greeting ? "welcome" : anyOf(SMALL_TALK[helper].filter((each) => each !== "welcome"));
		if (greeting) {
			this.welcomed = true;
			person.play("m_wave_01");
		}
		this.talk(helper, person, line);
	}

	dispose(): void {
		leaveFrom({ at: [this.you.at.x, this.you.at.z], facing: this.you.facing });
		for (const person of [...this.office.people]) person.dispose();
		this.footShadow.dispose();
		for (const model of this.models.values()) model.traverse((part) => {
			if (part instanceof THREE.Mesh) part.geometry.dispose();
		});
	}
}
