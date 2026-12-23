// Fork addition (Specs)
import { describe, expect, it } from "vitest";
import type { Suggestion } from "../../components/chat/composerSuggest";
import { parseAppLink, planAppLink } from "../app-links";
import { specLink, withSpecLevel, withSpecMatches, type SpecMention } from "./spec-mentions";

const spec = (id: string, title: string): SpecMention => ({ id, title, href: specLink("my app", id) });
const specs = [spec("F-1", "Wall of notes"), spec("F-2", "Sharing a wall"), spec("F-12", "Export")];
const files: Suggestion[] = [{ value: "src/wall.ts", label: "wall.ts" }];
const labels = (rows: Suggestion[]) => rows.map((r) => r.label);

describe("features in the @ menu", () => {
	it("opens as one level of the tree and goes back", () => {
		const root = withSpecLevel(() => files, specs, [], "Specs", (n) => `${n} features`);
		expect(root.at(-1)).toMatchObject({ label: "Specs", detail: "3 features", opens: ["specs"] });
		expect(labels(withSpecLevel(() => files, specs, root.at(-1)!.opens!, "Specs", String))).toEqual(["Specs", "Wall of notes", "Sharing a wall", "Export"]);
		expect(withSpecLevel(() => files, undefined, [], "Specs", String)).toEqual(files);
	});

	it("puts an exact id first and other matches after the files", () => {
		expect(labels(withSpecMatches(files, specs, "f-1", "Specs"))).toEqual(["Wall of notes", "wall.ts", "Export"]);
		expect(labels(withSpecMatches(files, specs, "wall", "Specs"))).toEqual(["wall.ts", "Wall of notes", "Sharing a wall"]);
	});

	it("links to a feature and a rule in the app", () => {
		const link = specLink("my app", "F-12");
		expect(planAppLink(parseAppLink(link)!, () => ({ cloud: false }))).toEqual({ open: "specs", projectId: "my app", feature: "F-12", rule: undefined });
		expect(parseAppLink(`${link}#r-3`)).toEqual({ kind: "specs", projectId: "my app", feature: "F-12", rule: "R-3" });
		expect(parseAppLink(`${link}/x`)).toBeUndefined();
	});
});
