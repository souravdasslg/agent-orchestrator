// @vitest-environment node
// Fork addition (Crew): the preview's default crew is the daemon's, so the
// fake engine never drifts from the engine.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_CREW } from "./crew-fixtures";

const daemonDefaults = JSON.parse(readFileSync(new URL("../../../../../backend/internal/domain/crew_defaults.json", import.meta.url), "utf8")) as Array<Record<string, unknown>>;

describe("the default crew", () => {
	it("matches the daemon's defaults member for member", () => {
		const fields = ["id", "role", "name", "look", "description", "instructions", "callWhen", "access"] as const;
		const preview = DEFAULT_CREW.map((member) => Object.fromEntries(fields.map((field) => [field, member[field]])));
		expect(preview).toEqual(daemonDefaults);
		expect(DEFAULT_CREW.every((member) => member.builtIn)).toBe(true);
	});
});
