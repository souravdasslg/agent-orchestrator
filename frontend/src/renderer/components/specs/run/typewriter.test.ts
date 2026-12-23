import { describe, expect, it } from "vitest";
import { Typewriter } from "./typewriter";

function run(writer: Typewriter, seconds: number) {
	let sent = "";
	for (let t = 0; t < seconds; t += 1 / 60) sent += writer.step(1 / 60);
	return sent;
}

describe("Typewriter", () => {
	it("shows a letter only after it has landed", () => {
		const writer = new Typewriter();
		writer.setText("Finds words.");
		expect(run(writer, 0.3).length).toBeGreaterThan(3);
		expect(writer.shown).toBe("");
		run(writer, 2);
		expect(writer.shown).toBe("Finds words.");
		expect(writer.flying).toBe(0);
	});

	it("writes every letter once, line after line, however the text arrives", () => {
		const writer = new Typewriter();
		let sent = "";
		for (const text of ["Fin", "Finds words.\nRes", "Finds words.\nResults open."]) {
			writer.setText(text);
			sent += run(writer, 1.5);
		}
		sent += run(writer, 4);
		expect(sent).toBe("Finds words.Results open.");
		expect(writer.shown).toBe("Results open.");
	});

	it("goes faster when it is far behind", () => {
		const writer = new Typewriter();
		writer.setText("x".repeat(600));
		run(writer, 9);
		expect(writer.shown.length).toBeGreaterThan(500);
	});

	it("keeps the finished lines, and is done only when the last letter has landed", () => {
		const writer = new Typewriter();
		writer.setText("One.\nTwo.");
		run(writer, 0.3);
		expect(writer.done).toBe(false);
		run(writer, 4);
		expect(writer.past).toEqual(["One."]);
		expect(writer.done).toBe(true);
	});

	it("starts from an empty page when the text is written again", () => {
		const writer = new Typewriter();
		writer.setText("The first try.\nWith a rule.");
		run(writer, 5);
		writer.setText("");
		expect(writer.shown).toBe("");
		expect(writer.past).toEqual([]);
		writer.setText("Second.");
		expect(run(writer, 2)).toBe("Second.");
	});
});
