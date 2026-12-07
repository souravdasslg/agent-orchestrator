import { describe, expect, it } from "vitest";
import { DEFAULT_CREW } from "./crew-fixtures";
import { hintCalling, linksIn, membersCalledBy, mentionsIn } from "./crew-match";

const crew = DEFAULT_CREW.map((member, position) => ({ ...member, projectId: "notes", position }));
const names = (text: string) => membersCalledBy(text, crew).map((member) => member.name);

describe("crew matching", () => {
	it("finds each link once, without trailing punctuation, and knows a Figma link", () => {
		const text = "See https://www.figma.com/design/X/editor?node-id=4-21. Also https://github.com/o/r/pull/1, and https://www.figma.com/design/X/editor?node-id=4-21";
		expect(linksIn(text)).toEqual([
			{ url: "https://www.figma.com/design/X/editor?node-id=4-21", kind: "figma" },
			{ url: "https://github.com/o/r/pull/1", kind: "github" },
		]);
		expect(linksIn("https://notfigma.com.example/x")).toEqual([{ url: "https://notfigma.com.example/x", kind: "other" }]);
	});

	it("calls in the Designer for a Figma link", () => {
		expect(names("Dark mode. Design: https://www.figma.com/design/X/editor")).toEqual(["Designer"]);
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

	it("names the hint that called a member", () => {
		const builder = crew.find((member) => member.id === "builder");
		if (!builder) throw new Error("no Builder in the sample crew");
		expect(hintCalling("padding fix", builder)).toBe("fix");
		expect(hintCalling("padding", builder)).toBeUndefined();
	});

	it("reads @mentions by name or id, any case, once each", () => {
		expect(mentionsIn("@builder and @QA, then @Builder again; @nobody", crew)).toEqual(["builder", "qa"]);
	});
});
