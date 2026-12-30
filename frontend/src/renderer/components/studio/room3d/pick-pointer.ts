// Fork addition (Crew). What the pointer is on in a room, and what a click
// there picks. A press that drags turns the view instead.
import type { StageEvents } from "../studio-stage";
import type { RoomPick } from "./room";

const DRAG = 4;

const samePick = (a: RoomPick | null, b: RoomPick | null) => a?.kind === b?.kind && (a?.kind !== "member" || b?.kind !== "member" || a.memberId === b.memberId);

export class PickPointer {
	hovered: RoomPick | null = null;
	private pressed: { x: number; y: number } | undefined;

	constructor(
		private readonly host: HTMLElement,
		private readonly canvas: HTMLCanvasElement,
		private readonly pickAt: (event: PointerEvent) => RoomPick | null,
		private readonly events: Pick<StageEvents, "onPick" | "onHover">,
		private readonly changed: () => void,
	) {
		canvas.addEventListener("pointerdown", this.press);
		canvas.addEventListener("pointermove", this.hover);
		canvas.addEventListener("pointerup", this.release);
		canvas.addEventListener("pointerleave", this.leave);
	}

	private readonly press = (event: PointerEvent): void => {
		this.pressed = { x: event.clientX, y: event.clientY };
	};

	private readonly release = (event: PointerEvent): void => {
		const from = this.pressed;
		this.pressed = undefined;
		if (!from || event.button !== 0 || Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG) return;
		const pick = this.pickAt(event);
		if (pick) this.events.onPick(pick);
	};

	private readonly hover = (event: PointerEvent): void => {
		if (!event.buttons) this.setHovered(this.pickAt(event), event);
	};

	private readonly leave = (event: PointerEvent): void => this.setHovered(null, event);

	private setHovered(pick: RoomPick | null, event: PointerEvent): void {
		const changed = !samePick(pick, this.hovered);
		this.hovered = pick;
		const box = this.host.getBoundingClientRect();
		if (changed || (pick && pick.kind !== "member")) this.events.onHover(pick, { x: event.clientX - box.left, y: event.clientY - box.top });
		if (changed) this.changed();
	}

	dispose(): void {
		this.canvas.removeEventListener("pointerdown", this.press);
		this.canvas.removeEventListener("pointermove", this.hover);
		this.canvas.removeEventListener("pointerup", this.release);
		this.canvas.removeEventListener("pointerleave", this.leave);
	}
}
