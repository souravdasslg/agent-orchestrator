import { relative } from "node:path";
import type { Plugin } from "vite";
import table from "./brand-text.json";

export interface BrandEntry {
	file: string;
	from: string;
	to: string;
	count: number;
}

export function brandText(entries: readonly BrandEntry[], root: string, warn: (message: string) => void) {
	const byFile = new Map<string, BrandEntry[]>();
	for (const entry of entries) {
		const group = byFile.get(entry.file) ?? [];
		group.push(entry);
		byFile.set(entry.file, group);
	}
	const apply = (source: string, filename: string): string | undefined => {
		const file = relative(root, filename.split("?")[0]).replaceAll("\\", "/");
		const group = byFile.get(file);
		if (!group) return;
		let result = source;
		let drift = false;
		for (const { from, to, count } of group) {
			const parts = result.split(from);
			if (parts.length - 1 !== count) {
				drift = true;
				warn(`${file}: ${JSON.stringify(from)}: expected ${count}, found ${parts.length - 1}`);
			} else {
				result = parts.join(to);
			}
		}
		return drift ? undefined : result;
	};
	return {
		name: "fork-brand-text",
		enforce: "pre",
		transform: (source: string, filename: string) => (filename.split("?")[0].endsWith(".html") ? undefined : apply(source, filename)),
		transformIndexHtml: {
			order: "pre" as const,
			handler: (html: string, { filename }: { filename: string }) => apply(html, filename),
		},
	} satisfies Plugin;
}

export function forkBrandText(): Plugin | undefined {
	if (process.env.VITE_AO_SHELL !== "1" || process.env.VITEST) return;
	return brandText(table, process.cwd(), (message) => console.warn(`[fork-brand-text] ${message}`));
}
