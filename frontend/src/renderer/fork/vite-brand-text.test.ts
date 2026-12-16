// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import table from "./brand-text.json";
import { brandText, forkBrandText, type BrandEntry } from "./vite-brand-text";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const entry = (file: string): BrandEntry => ({ file, from: "Upstream App", to: "Builder HQ", count: 2 });

it("enables the plugin only when the shell flag is on outside vitest", () => {
	const prevShell = process.env.VITE_AO_SHELL;
	const prevVitest = process.env.VITEST;
	try {
		process.env.VITE_AO_SHELL = "1";
		process.env.VITEST = "true";
		expect(forkBrandText()).toBeUndefined();

		delete process.env.VITEST;
		expect(forkBrandText()?.name).toBe("fork-brand-text");

		process.env.VITE_AO_SHELL = "0";
		expect(forkBrandText()).toBeUndefined();
	} finally {
		if (prevShell === undefined) delete process.env.VITE_AO_SHELL;
		else process.env.VITE_AO_SHELL = prevShell;
		if (prevVitest === undefined) delete process.env.VITEST;
		else process.env.VITEST = prevVitest;
	}
});

it("replaces only exact matches in listed source and HTML", () => {
	const warn = vi.fn();
	const plugin = brandText([entry("src/fixture.ts"), entry("index.html")], root, warn);
	expect(plugin.transform?.("Upstream App; Upstream App", `${root}src/fixture.ts?query`)).toBe("Builder HQ; Builder HQ");
	expect(plugin.transform?.("Upstream App", `${root}src/other.ts`)).toBeUndefined();
	expect(plugin.transformIndexHtml.handler("<title>Upstream App Upstream App</title>", { filename: `${root}index.html` })).toBe("<title>Builder HQ Builder HQ</title>");
	expect(warn).not.toHaveBeenCalled();
});

it("warns and leaves a file unchanged when the expected count drifts", () => {
	const warn = vi.fn();
	const plugin = brandText([entry("src/fixture.ts")], root, warn);
	expect(plugin.transform?.("Upstream App", `${root}src/fixture.ts`)).toBeUndefined();
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("expected 2, found 1"));
});

it("still matches every registered replacement", () => {
	const warn = vi.fn();
	const plugin = brandText(table, root, warn);
	for (const file of new Set(table.map((item) => item.file))) {
		const filename = `${root}${file}`;
		const source = readFileSync(filename, "utf8");
		const result = file.endsWith(".html")
			? plugin.transformIndexHtml.handler(source, { filename })
			: plugin.transform?.(source, filename);
		expect(result, file).toBeDefined();
		expect(result, file).not.toBe(source);
	}
	expect(warn.mock.calls).toEqual([]);
});
