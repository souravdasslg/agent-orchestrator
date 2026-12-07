import { describe, expect, it } from "vitest";
import { DEFAULT_CREW } from "./crew-fixtures";
import { callsFor, linksIn, mentionsIn } from "./crew-match";

const crew = DEFAULT_CREW.map((member, position) => ({ ...member, projectId: "notes", position }));
const names = (text: string) => callsFor(text, crew).map((call) => call.member.name);

describe("crew matching", () => {
	it("finds each link once, without trailing punctuation, and knows a Figma link", () => {
		const text = "See https://www.figma.com/design/X/editor?node-id=4-21. Also https://github.com/o/r/pull/1, and https://www.figma.com/design/X/editor?node-id=4-21";
		expect(linksIn(text)).toEqual([
			{ url: "https://www.figma.com/design/X/editor?node-id=4-21", kind: "figma" },
			{ url: "https://github.com/o/r/pull/1", kind: "github" },
		]);
		expect(linksIn("https://notfigma.com.example/x")).toEqual([{ url: "https://notfigma.com.example/x", kind: "other" }]);
	});

	it("calls in the Designer for a Figma link, and names the link", () => {
		const calls = callsFor("Dark mode. Design: https://www.figma.com/design/X/editor", crew);
		expect(calls.map((call) => [call.member.name, call.hint, call.link?.kind])).toEqual([["Designer", "figma.com", "figma"]]);
	});

	it("matches a word hint as a whole word with its common endings, in roster order", () => {
		expect(names("Fix the padding and test both themes")).toEqual(["Builder", "QA"]);
		expect(names("Padding on the latest screens")).toEqual(["Designer"]);
		expect(names("Adding tests for what we fixed")).toEqual(["Builder", "QA"]);
		expect(names("Prefix the attestation at this address")).toEqual([]);
	});

	it("never returns the Captain, who leads every job anyway", () => {
		expect(names("Plans every job")).not.toContain("Captain");
	});

	it("names the hint that called a member, with no link for a word", () => {
		const builder = callsFor("padding fix", crew).find((call) => call.member.id === "builder");
		expect(builder).toMatchObject({ hint: "fix", link: undefined });
		expect(callsFor("padding", crew).some((call) => call.member.id === "builder")).toBe(false);
	});

	it("reads @mentions by name or id, any case, once each", () => {
		expect(mentionsIn("@builder and @QA, then @Builder again; @nobody", crew)).toEqual(["builder", "qa"]);
	});

	it("reads a two-word name, and no @ inside a word", () => {
		const docs = { ...crew[2], id: "docs-writer", name: "Docs writer" };
		expect(mentionsIn("@Docs writer, add a note for @QA", [...crew, docs])).toEqual(["docs-writer", "qa"]);
		expect(mentionsIn("mail me at me@builder.dev", crew)).toEqual([]);
	});
});
