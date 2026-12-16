// @vitest-environment node
import { expect, it } from "vitest";
// @ts-expect-error plain ESM script without declaration file
import { checkHookSurface, parseNumstat, parseRegistry, runHookSurface } from "../../../../scripts/fork/hook-surface.mjs";

it("parses registered files from the markdown table", () => {
	const registered = parseRegistry([
		"| File | Purpose | Lines |",
		"|---|---|---|",
		"| `README.md` | Fork notice | +2/-0 |",
		"| `frontend/src/main.ts` | Window hooks | +12/-2 |",
	].join("\n"));
	expect([...registered]).toEqual(["README.md", "frontend/src/main.ts"]);
});

it("flags unregistered upstream files and sums touched lines", () => {
	const rows = parseNumstat("2\t0\tREADME.md\n5\t1\tfrontend/src/unlisted.ts\n");
	const result = checkHookSurface(new Set(["README.md", "docs/old.md"]), rows);
	expect(result.missing).toEqual(["frontend/src/unlisted.ts"]);
	expect(result.stale).toEqual(["docs/old.md"]);
	expect(result.totalAdded).toBe(7);
	expect(result.totalDeleted).toBe(1);
});

it("verifies every upstream file modified in this repository is registered", () => {
	const result = runHookSurface();
	expect(result.missing).toEqual([]);
	expect(result.count).toBeGreaterThan(0);
});
