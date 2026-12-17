import { dirname, relative, resolve } from "node:path";
import type { Plugin } from "vite";
// @ts-expect-error plain ESM helper shared with scripts/fork/fork-check.mjs
import { applyBrandEntries, groupBrandEntries } from "../../../../scripts/fork/brand-text-matcher.mjs";
import table from "./brand-text.json";

export interface BrandEntry {
	file: string;
	from: string;
	to: string;
	count: number;
}

export function brandText(entries: readonly BrandEntry[], initialRoot: string, warn: (message: string) => void) {
	const byFile: Map<string, BrandEntry[]> = groupBrandEntries(entries);
	let root = initialRoot;
	const seen = new Set<string>();
	const apply = (source: string, filename: string): string | undefined => {
		const file = relative(root, filename.split("?")[0]).replaceAll("\\", "/");
		const group = byFile.get(file);
		if (!group) return;
		seen.add(file);
		const { output, changed, misses }: { output: string; changed: boolean; misses: string[] } = applyBrandEntries(source, file, group);
		for (const miss of misses) warn(miss);
		return changed ? output : undefined;
	};
	return {
		name: "fork-brand-text",
		enforce: "pre",
		configResolved(config: { root?: string }) {
			if (config.root) root = config.root;
		},
		resolveId(source: string, importer?: string) {
			if (importer && source === "./tray-catalog.generated") {
				return resolve(dirname(importer), "./tray-catalog-fork.generated.ts");
			}
			return null;
		},
		transform: (source: string, filename: string) => (filename.split("?")[0].endsWith(".html") ? undefined : apply(source, filename)),
		transformIndexHtml: {
			order: "pre" as const,
			handler: (html: string, { filename }: { filename: string }) => apply(html, filename),
		},
		buildEnd() {
			if (seen.size === 0) return;
			for (const file of byFile.keys()) {
				const isHtml = file.endsWith(".html");
				const isMain = file.startsWith("src/main") || file.startsWith("src/shared");
				const sawMain = [...seen].some((s) => s.startsWith("src/main"));
				if (sawMain && !isMain) continue;
				if (!sawMain && (isMain || isHtml)) continue;
				if (!seen.has(file)) warn(`${file}: listed in brand-text.json but not seen in build`);
			}
		},
	} satisfies Plugin;
}

export function forkBrandText(): Plugin | undefined {
	if (process.env.VITE_AO_SHELL !== "1" || process.env.VITEST) return;
	return brandText(table, process.cwd(), (message) => console.warn(`[fork-brand-text] ${message}`));
}
