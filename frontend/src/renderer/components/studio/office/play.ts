// Fork addition (Crew). You and the things around you: what is within reach,
// what E does with it, and what you are in the middle of. Parts of the app are
// only pointed out from here; the page opens them.
import * as THREE from "three";
import { ARCADE_PLAYER, COFFEE_MACHINE, DESTINATIONS, HELPERS, type OfficePlace, SEATS, TELESCOPE, YOUR_CHAIR } from "../../../lib/studio/office-plan";
import { type InReach, type Pastimes, sameReach, SEAT_REACH, THINGS } from "../../../lib/studio/office-things";
import type { RoomView, StageEvents } from "../studio-stage";
import type { Building } from "./building";
import type { Cat } from "./cat";
import type { OfficeCrew } from "./crew";
import { Basketball, BugSquash } from "./games";
import type { Fire } from "./gadgets";
import { CarriedLight, carriedMaterial } from "./light";
import type { ClipName, Office } from "./person";
import type { OfficeScreens } from "./screens";
import { CITY_SIGHTS } from "./sky";
import type { OfficeSound } from "./sound";
import type { Walker } from "./walker";

/** A camera of its own, in place of the one behind you. */
export interface CloseUp {
	position: THREE.Vector3;
	target: THREE.Vector3;
	fov: number;
}

const PEOPLE = 2.3;
const CAT = 1.3;
const BALL = 1.5;
const LIFT = { opens: 2.4, slides: 1.15 };
const DANCES: readonly ClipName[] = ["m_dancing_cool", "m_dancing_silly", "m_dancing_neutral"];
const COFFEE = { brews: 1.7, lasts: 60 };
const MUSIC = DESTINATIONS.dance.at;

export interface Surroundings {
	office: Office;
	building: Building;
	crew: OfficeCrew;
	cat: Cat;
	screens: OfficeScreens;
	walker: Walker;
	fire: Fire;
	sound: OfficeSound;
	events: StageEvents;
}

export class OfficePlay {
	readonly ball: Basketball;
	/** Set while you look at something closely. */
	closeUp: CloseUp | undefined;
	private readonly game: BugSquash;
	private readonly mug = new THREE.Group();
	private readonly mugLight = new CarriedLight();
	private readonly doors: ReadonlyArray<{ door: THREE.Mesh; shut: number; way: number }>;
	private near: InReach | undefined;
	private view: RoomView | undefined;
	private playing: "arcade" | "telescope" | undefined;
	private dances = 0;
	private sight = 0;
	private brewing = 0;
	private coffeeLeft = 0;
	private open = 0;
	private walked = 0;
	private asking = "";

	constructor(private readonly around: Surroundings) {
		const { building, office, sound, events } = around;
		this.ball = new Basketball(office, sound, (news) => events.onGame?.(news));
		this.game = new BugSquash(sound);
		this.doors = (["lift_l", "lift_r"] as const).flatMap((name, index) => {
			const door = building.parts.get(name);
			return door ? [{ door, shut: door.position.x, way: index ? 1 : -1 }] : [];
		});
		const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.03, 0.085, 20), carriedMaterial(new THREE.MeshStandardMaterial({ color: "#f3ede2", roughness: 0.5 }), this.mugLight));
		const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.032, 20).rotateX(-Math.PI / 2).translate(0, 0.036, 0), carriedMaterial(new THREE.MeshStandardMaterial({ color: "#3a2114", roughness: 0.3 }), this.mugLight));
		this.mug.add(cup, coffee);
		around.crew.object.add(this.ball.object);
	}

	show(view: RoomView): void {
		const { sound, crew } = this.around;
		const asking = view.model.people.filter(({ mark }) => mark === "waiting").map(({ memberId }) => memberId).join();
		if (this.view && asking && asking !== this.asking) sound.question();
		this.asking = asking;
		this.view = view;
		sound.enabled = view.sound ?? true;
		crew.youId = view.youId;
	}

	/** Something is going on that wants every frame. */
	get lively(): boolean {
		return this.game.running || this.ball.moving || (this.open > 0.01 && this.open < 0.99);
	}

	/** Your own body would be in the way of these. */
	get hidesYou(): boolean {
		return this.playing !== undefined;
	}

	// ---------------------------------------------------------------- what is near

	private find(): InReach | undefined {
		if (this.playing === "arcade") return { kind: "play", id: "leave" };
		if (this.playing === "telescope") return { kind: "play", id: "lookOn" };
		if (this.ball.held) return { kind: "play", id: "throw" };
		const { crew, cat, office } = this.around;
		const { you } = crew;
		const [aheadX, aheadZ] = [Math.sin(you.facing), Math.cos(you.facing)];
		const apart = (x: number, z: number) => {
			const [dx, dz] = [x - you.at.x, z - you.at.z];
			const away = Math.hypot(dx, dz);
			return { away, ahead: (dx * aheadX + dz * aheadZ) / (away || 1) };
		};
		let best: InReach | undefined;
		let least = Number.POSITIVE_INFINITY;
		const offer = (is: InReach, score: number) => {
			if (score >= least) return;
			least = score;
			best = is;
		};
		const person = (is: InReach, at: THREE.Vector3) => {
			const { away, ahead } = apart(at.x, at.z);
			if (away < PEOPLE) offer(is, away - 0.9 * ahead - 0.35);
		};
		for (const [id, { person: { at } }] of crew.members()) person({ kind: "member", id }, at);
		for (const id of HELPERS) {
			const helper = crew.personOf(id);
			if (helper) person({ kind: "helper", id }, helper.at);
		}
		const toCat = apart(cat.at.x, cat.at.z).away;
		if (toCat < CAT) offer({ kind: "play", id: "cat" }, toCat - 1);
		for (const { is, at, reach } of THINGS) {
			if (is.kind === "app" && !this.view?.apps?.includes(is.id)) continue;
			const { away, ahead } = apart(at[0], at[1]);
			if (away < reach) offer(is, (away / reach) * 1.1 - 0.45 * ahead);
		}
		const { x, z } = this.ball.object.position;
		const toBall = apart(x, z).away;
		if (toBall < BALL) offer({ kind: "play", id: "ball" }, toBall - 1.2);
		if (!you.seated && this.seatNear()) offer({ kind: "play", id: "sit" }, 0.75);
		return office.still && best?.kind === "play" && best.id === "ball" ? undefined : best;
	}

	private seatNear(): OfficePlace | undefined {
		const { office, crew } = this.around;
		const away = ({ at }: OfficePlace) => Math.hypot(at[0] - crew.you.at.x, at[1] - crew.you.at.z);
		const [nearest] = SEATS.filter((seat) => away(seat) < SEAT_REACH && ![...office.people].some((person) => person !== crew.you && Math.hypot(person.at.x - seat.at[0], person.at.z - seat.at[1]) < 0.45)).sort((a, b) => away(a) - away(b));
		return nearest;
	}

	// ---------------------------------------------------------------- using it

	use(down: boolean): void {
		const { near } = this;
		const { crew, sound, events } = this.around;
		const { you } = crew;
		if (near?.kind === "play" && near.id === "throw") {
			if (this.ball.charge(down, { x: you.at.x, z: you.at.z, facing: you.facing })) {
				you.turn(Math.atan2(16.82 - you.at.x, 14 - you.at.z));
				you.play("m_cheer_03", { speed: 1.7, fade: 0.1 });
			}
			return;
		}
		if (!near || !down) return;
		sound.click();
		if (near.kind === "play") {
			this.enjoy(near.id);
			return;
		}
		if (near.kind === "app") {
			if (near.id === "lift") sound.lift();
			events.onUse?.(near);
			return;
		}
		const person = crew.personOf(near.id);
		if (person) you.faceTo(person.at);
		if (near.kind === "helper") {
			if (near.id === "barista") this.pour();
			if (near.id === "dj") sound.nextSong();
			crew.greet(near.id);
		}
		events.onUse?.(near);
	}

	private enjoy(what: Pastimes): void {
		const { crew, cat, sound, fire, walker } = this.around;
		const { you } = crew;
		switch (what) {
			case "sit": {
				const seat = this.seatNear();
				if (!seat) return;
				const settle = () => you.sit(seat, seat === YOUR_CHAIR ? you.sittingAtTable : you.relaxing);
				walker.go(seat, settle);
				return;
			}
			case "coffee":
				you.turn(COFFEE_MACHINE.facing);
				you.play("m_work_mid");
				sound.coffee();
				this.brewing = COFFEE.brews;
				return;
			case "dance":
				this.dance();
				return;
			case "music":
				sound.nextSong();
				return;
			case "fire":
				fire.lit = !fire.lit;
				return;
			case "ball":
				this.ball.pick();
				return;
			case "cat":
				cat.enjoy(you.at);
				you.faceTo(cat.at);
				sound.purr();
				return;
			case "arcade":
				this.playArcade();
				return;
			case "telescope":
			case "lookOn":
				this.lookOut();
				return;
			case "leave":
				this.leave();
				return;
			case "throw":
		}
	}

	private dance(): void {
		const { crew: { you }, sound } = this.around;
		if (you.seated) you.stand();
		you.play(DANCES[this.dances % DANCES.length], { fade: 0.35 });
		this.dances += 1;
		sound.music = true;
	}

	private pour(): void {
		this.brewing = COFFEE.brews;
		this.around.sound.coffee();
	}

	private playArcade(): void {
		const { building, crew, screens } = this.around;
		const screen = building.parts.get("screen_arcade1");
		if (!screen) return;
		const middle = new THREE.Box3().setFromObject(screen).getCenter(new THREE.Vector3());
		crew.you.place(ARCADE_PLAYER);
		crew.you.play("m_work_mid");
		this.playing = "arcade";
		const side = Math.sign(ARCADE_PLAYER.at[1] - middle.z) || 1;
		this.closeUp = { position: new THREE.Vector3(middle.x, middle.y + 0.24, middle.z + side * 0.86), target: middle, fov: 44 };
		screens.game = (now) => this.game.paint(now, this.view?.game);
	}

	private lookOut(): void {
		const { crew } = this.around;
		if (this.playing !== "telescope") crew.you.place(TELESCOPE);
		this.playing = "telescope";
		const sight = CITY_SIGHTS[this.sight % CITY_SIGHTS.length];
		this.sight += 1;
		this.closeUp = { position: new THREE.Vector3(TELESCOPE.at[0], 2, 17.4), target: sight, fov: 13 };
	}

	/** Steps back from what you were in the middle of; false when there was nothing. */
	leave(): boolean {
		if (this.ball.held) {
			this.ball.drop();
			return true;
		}
		if (!this.playing) return false;
		const { crew, screens } = this.around;
		if (this.playing === "arcade") {
			this.game.leave();
			screens.game = undefined;
		}
		this.playing = undefined;
		this.closeUp = undefined;
		crew.you.play(crew.you.idle);
		return true;
	}

	/** A key while you are in the middle of something; true when it was for that. */
	key(code: string, down: boolean): boolean {
		if (this.playing === "arcade") return this.game.key(code, down);
		if (this.playing === "telescope" && down) this.leave();
		return false;
	}

	// ---------------------------------------------------------------- every frame

	update(seconds: number, inside: boolean, camera: THREE.Vector3): void {
		const { crew, office, screens, sound, events, fire } = this.around;
		const { you } = crew;
		this.game.update(seconds);
		screens.playing = this.playing === "arcade";
		this.ball.update(seconds, { x: you.at.x, z: you.at.z, facing: you.facing });
		if (this.brewing > 0) {
			this.brewing -= seconds;
			if (this.brewing <= 0) {
				you.hold(this.mug);
				this.coffeeLeft = COFFEE.lasts;
				if (you.speed === 0 && !you.seated) you.play("m_drink_idle");
			}
		}
		if (this.coffeeLeft > 0) {
			this.coffeeLeft -= seconds;
			this.mugLight.update(office.dials, office.grid, you.at.x, you.at.z, office.still ? 1 : seconds);
			if (this.coffeeLeft <= 0) you.hold(undefined);
		}
		if (you.speed > 0.3 && inside) {
			this.walked += you.speed * seconds;
			const running = you.speed > 2.4;
			if (this.walked > (running ? 1.05 : 0.72)) {
				this.walked = 0;
				sound.footstep(running, you.at.z < 10);
			}
		}
		this.slideDoors(seconds);
		sound.update({ outdoors: camera.z > 10, toFire: fire.lit ? Math.hypot(camera.x + 8, camera.z - 14.1) : 99, toMusic: camera.distanceTo(new THREE.Vector3(MUSIC[0] + 1.7, 1.5, MUSIC[1])) }, crew.celebrating);
		const near = inside ? this.find() : undefined;
		if (sameReach(near, this.near)) return;
		this.near = near;
		events.onNear?.(near);
	}

	private slideDoors(seconds: number): void {
		const { office, crew } = this.around;
		const [x, z] = DESTINATIONS.lift.at;
		const someone = [...office.people].some(({ at, walking }) => (walking || (at === crew.you.at && crew.withYou)) && Math.hypot(at.x - x, at.z - z) < LIFT.opens);
		this.open += ((someone ? 1 : 0) - this.open) * (office.still ? 1 : Math.min(1, seconds * 2.4));
		for (const { door, shut, way } of this.doors) door.position.x = shut + way * this.open * LIFT.slides;
	}
}
