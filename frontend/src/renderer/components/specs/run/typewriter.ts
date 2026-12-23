// Fork addition (Specs): turns text that arrives in bursts into an even hand.
// A letter first leaves for the page, then lands; the page shows only what has landed.

const PER_SECOND = 36;
const LINE_REST = 0.7;
/** However much text comes in at once, the page is never further behind than about this. */
const CATCH_UP_SECONDS = 2.4;
export const LETTER_FLIGHT = 0.6;

export class Typewriter {
	private text = "";
	private lines: string[] = [""];
	private line = 0;
	private sent = 0;
	private landed = 0;
	private clock = 0;
	private rest = 0;
	private budget = 0;
	private hurried = false;
	private readonly inAir: Array<{ at: number; count: number }> = [];

	setText(text: string) {
		if (text === this.text) return;
		if (!text.startsWith(this.text)) this.restart();
		this.text = text;
		this.lines = text.split("\n").filter((line, i, all) => line || i === all.length - 1);
	}

	get shown(): string {
		return (this.lines[this.line] ?? "").slice(0, this.landed);
	}

	get past(): readonly string[] {
		return this.lines.slice(0, this.line);
	}

	get flying(): number {
		return this.sent - this.landed;
	}

	get done(): boolean {
		const last = this.lines.findLastIndex(Boolean);
		return last < 0 || (this.line >= last && this.landed >= this.lines[last]!.length);
	}

	hurry() {
		this.hurried = true;
	}

	step(dt: number): string {
		this.clock += dt;
		while (this.inAir[0] && this.inAir[0].at <= this.clock) this.landed += this.inAir.shift()!.count;

		const line = this.lines[this.line] ?? "";
		if (this.sent >= line.length) {
			const more = this.line < this.lines.length - 1 && Boolean(this.lines[this.line + 1]);
			if (!more || this.landed < line.length) return "";
			this.rest += dt;
			if (this.rest < (this.hurried ? LINE_REST / 4 : LINE_REST)) return "";
			this.rest = 0;
			this.line += 1;
			this.sent = 0;
			this.landed = 0;
			return "";
		}
		const behind = this.lines.slice(this.line + 1).join("").length + line.length - this.sent;
		this.budget += dt * Math.max(this.hurried ? PER_SECOND * 3 : PER_SECOND, behind / CATCH_UP_SECONDS);
		const count = Math.min(Math.floor(this.budget), line.length - this.sent);
		if (count <= 0) return "";
		this.budget -= Math.floor(this.budget);
		const letters = line.slice(this.sent, this.sent + count);
		this.sent += count;
		this.inAir.push({ at: this.clock + LETTER_FLIGHT, count });
		return letters;
	}

	settle() {
		this.line = Math.max(0, this.lines.findLastIndex(Boolean));
		this.sent = this.landed = (this.lines[this.line] ?? "").length;
		this.inAir.length = 0;
	}

	private restart() {
		this.line = this.sent = this.landed = this.rest = this.budget = 0;
		this.hurried = false;
		this.inAir.length = 0;
	}
}
