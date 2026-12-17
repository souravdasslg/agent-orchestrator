// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each(["main", "studio-main", "map-main", "plans-main", "artifact-snapshot-main"])(
	"loads the fork stylesheet after upstream styles in %s",
	(entry) => {
		const source = readFileSync(new URL(`../${entry}.tsx`, import.meta.url), "utf8");
		expect(source).toMatch(/import "\.\/styles\.css";\r?\nimport "\.\/fork\/fork\.css";/);
	},
);

it("scopes every style rule in fork.css strictly under html[data-bhq] and avoids Tailwind utility selectors", () => {
	const css = readFileSync(new URL("./fork.css", import.meta.url), "utf8");
	const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
	const selectors: string[] = [];
	let depth = 0;
	let inKeyframes = false;
	let buf = "";
	for (const ch of stripped) {
		if (ch === "{") {
			const header = buf.trim();
			if (depth === 0 && header.startsWith("@keyframes")) {
				inKeyframes = true;
			} else if (!inKeyframes && header && !header.startsWith("@")) {
				selectors.push(...header.split(",").map((s) => s.trim()).filter(Boolean));
			}
			buf = "";
			depth++;
		} else if (ch === "}") {
			depth--;
			if (depth === 0) inKeyframes = false;
			buf = "";
		} else if (ch === ";" && depth === 0) {
			buf = "";
		} else {
			buf += ch;
		}
	}
	expect(selectors.length).toBeGreaterThan(0);
	for (const sel of selectors) {
		expect(sel, `Unscoped selector in fork.css: ${sel}`).toMatch(/^html\[data-bhq/);
		expect(sel, `Tailwind utility class selector in fork.css: ${sel}`).not.toMatch(
			/\.(?:bg|text|border|rounded|px|py|p|mx|my|m|flex|grid|gap|h|w|size|shadow|ring|opacity)-/,
		);
	}
});
