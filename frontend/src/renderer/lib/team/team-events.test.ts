// @vitest-environment node
import { describe, expect, it } from "vitest";
import { plainText, projectPageUrl, readActivity, readHello, readProgram, teamAddress } from "./team-events";

const step = { v: 1, id: "e1", at: "2026-12-30T10:00:00.000Z", person: { id: "sam", name: "Sam" }, agent: { id: "a", name: "Claude" }, state: "started", doing: "reading" };
const ADDRESS = "http://127.0.0.1:47800";

describe("reading what a team program says", () => {
	it("keeps only the fields it knows", () => {
		expect(readActivity({ ...step, command: "rm -rf /", person: { ...step.person, email: "x" } })).toEqual({
			id: "e1",
			at: Date.parse(step.at),
			person: { id: "sam", name: "Sam", you: false },
			agent: { id: "a", name: "Claude" },
			state: "started",
			doing: "reading",
		});
	});

	it("calls an unknown kind of work other, and leaves out a step it can't place", () => {
		expect(readActivity({ ...step, doing: "juggling" })?.doing).toBe("other");
		for (const broken of [null, "x", [], {}, { ...step, id: "" }, { ...step, at: "soon" }, { ...step, state: "exploded" }, { ...step, person: { id: "sam", name: " \u200b " } }, { ...step, agent: undefined }]) {
			expect(readActivity(broken)).toBeUndefined();
		}
	});

	it("cuts names to size and drops characters that hide or turn text around", () => {
		expect(plainText("  Sam\u202e\n\u0000 K\u200b  ")).toBe("Sam K");
		expect(plainText("👩".repeat(500))).toBe("👩".repeat(60));
		expect(plainText({ toString: () => "Sam" })).toBe("");
	});

	it("reads the team's state, and never guesses that it is sharing", () => {
		expect(readHello({ team: 1, name: "Night shift", sharing: true, listening: "on", since: step.at })).toEqual({ name: "Night shift", sharing: true, listening: "on", since: Date.parse(step.at) });
		expect(readHello({ team: 1, name: "Night shift", sharing: "yes", listening: "maybe" })).toMatchObject({ sharing: false, listening: "off" });
		expect(readHello({ team: 2 })).toBeUndefined();
	});
});

describe("the address of a team program", () => {
	it("takes a port or an address on this computer", () => {
		for (const typed of ["47800", " localhost:47800 ", "127.0.0.1:47800", "http://localhost:47800/ui/settings", ADDRESS]) expect(teamAddress(typed)).toBe(ADDRESS);
	});

	it("refuses any other computer, scheme or a login in the address", () => {
		for (const typed of ["", "example.com", "http://192.168.1.4:47800", "https://127.0.0.1:47800", "http://127.0.0.1", "http://127.0.0.1.example.com:80", "http://me:pw@127.0.0.1:47800", "http://127.0.0.1:47800@example.com:99", "javascript:alert(1)", "file:///etc/passwd"]) {
			expect(teamAddress(typed), typed).toBeUndefined();
		}
	});

	it("only follows the program to its own pages", () => {
		const program = { team: 1, name: "Night shift", events: "/team/events", settings: "/ui/settings", projectSettings: "/ui/project/{projectId}" };
		expect(readProgram(ADDRESS, program)).toEqual({ name: "Night shift", events: `${ADDRESS}/team/events`, settings: `${ADDRESS}/ui/settings`, projectSettings: `${ADDRESS}/ui/project/{projectId}` });
		expect(readProgram(ADDRESS, { ...program, settings: "//example.com/x", projectSettings: "/ui/project" })).toMatchObject({ settings: undefined, projectSettings: undefined });
		for (const events of ["https://example.com/events", "//example.com/events", "/\\example.com/events", 7, undefined]) expect(readProgram(ADDRESS, { ...program, events })).toBeUndefined();
		expect(readProgram(ADDRESS, { ...program, team: 2 })).toBeUndefined();
	});

	it("puts a project's id into the address without letting it change the address", () => {
		expect(projectPageUrl(`${ADDRESS}/ui/project/{projectId}`, "../a b?$&")).toBe(`${ADDRESS}/ui/project/..%2Fa%20b%3F%24%26`);
	});
});
