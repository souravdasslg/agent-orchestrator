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

function splitTopLevelSelectors(header: string): string[] {
	const out: string[] = [];
	let paren = 0;
	let bracket = 0;
	let current = "";
	for (const ch of header) {
		if (ch === "(") paren++;
		else if (ch === ")") paren = Math.max(0, paren - 1);
		else if (ch === "[") bracket++;
		else if (ch === "]") bracket = Math.max(0, bracket - 1);
		if (ch === "," && paren === 0 && bracket === 0) {
			if (current.trim()) out.push(current.trim());
			current = "";
		} else {
			current += ch;
		}
	}
	if (current.trim()) out.push(current.trim());
	return out;
}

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
				selectors.push(...splitTopLevelSelectors(header));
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
	for (const required of [
		"--bhq-bg-main:",
		"--bhq-accent:",
		"--bhq-warn:",
		"--bhq-code:",
		"--bhq-faint:",
		'data-bhq-material="subtle"',
		'data-bhq-material="glass"',
	]) {
		expect(css).toContain(required);
	}
});
