// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

it("registers fork-brand-text in both vite.main.config.ts and vite.renderer.config.ts when VITE_AO_SHELL=1", async () => {
	const prevShell = process.env.VITE_AO_SHELL;
	const prevVitest = process.env.VITEST;
	try {
		process.env.VITE_AO_SHELL = "1";
		delete process.env.VITEST;
		const mainMod = await import("../../../vite.main.config");
		const rendererMod = await import("../../../vite.renderer.config");
		const env = { mode: "production", command: "build" as const };
		const resolveConfig = (mod: { default: unknown }) =>
			(typeof mod.default === "function" ? (mod.default as (e: typeof env) => { plugins?: unknown })(env) : (mod.default as { plugins?: unknown }));
		const mainConfig = resolveConfig(mainMod);
		const rendererConfig = resolveConfig(rendererMod);
		const hasPlugin = (plugins: unknown) =>
			Array.isArray(plugins) &&
			plugins.flat(Infinity).some((p) => Boolean(p && typeof p === "object" && "name" in p && p.name === "fork-brand-text"));
		expect(hasPlugin(mainConfig.plugins)).toBe(true);
		expect(hasPlugin(rendererConfig.plugins)).toBe(true);
	} finally {
		if (prevShell === undefined) delete process.env.VITE_AO_SHELL;
		else process.env.VITE_AO_SHELL = prevShell;
		if (prevVitest === undefined) delete process.env.VITEST;
		else process.env.VITEST = prevVitest;
	}
});

it("enables VITE_AO_SHELL=1 by default on Electron Forge dev, package, make, and publish scripts", () => {
	const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
	for (const script of ["dev", "package", "make", "publish"]) {
		expect(pkg.scripts[script], script).toContain("VITE_AO_SHELL=${VITE_AO_SHELL:-1}");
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

it("keeps applying matched entries in a file when another entry in the same file misses", () => {
	const warn = vi.fn();
	const plugin = brandText(
		[
			{ file: "src/fixture.ts", from: "Good Match", to: "Builder HQ", count: 1 },
			{ file: "src/fixture.ts", from: "Missing Match", to: "Builder HQ", count: 1 },
		],
		root,
		warn,
	);
	expect(plugin.transform?.("Good Match stays updated", `${root}src/fixture.ts`)).toBe("Builder HQ stays updated");
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("expected 1, found 0"));
});

it("swaps ./tray-catalog.generated to ./tray-catalog-fork.generated.ts via resolveId", () => {
	const plugin = brandText([], root, vi.fn());
	const resolved = plugin.resolveId("./tray-catalog.generated", `${root}src/main/tray.ts`);
	expect(resolved).toBe(resolve(root, "src/main/tray-catalog-fork.generated.ts"));
	expect(plugin.resolveId("./other", `${root}src/main/tray.ts`)).toBeNull();
});

it("takes root from configResolved and warns in buildEnd when a listed file is never seen", () => {
	const warn = vi.fn();
	const plugin = brandText(
		[
			{ file: "src/main/seen.ts", from: "Upstream", to: "Builder HQ", count: 1 },
			{ file: "src/main/unseen.ts", from: "Upstream", to: "Builder HQ", count: 1 },
		],
		"/wrong-root",
		warn,
	);
	plugin.configResolved({ root });
	expect(plugin.transform?.("Upstream", `${root}src/main/seen.ts`)).toBe("Builder HQ");
	plugin.buildEnd();
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("src/main/unseen.ts: listed in brand-text.json but not seen in build"));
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
