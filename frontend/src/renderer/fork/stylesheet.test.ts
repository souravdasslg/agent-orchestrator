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
