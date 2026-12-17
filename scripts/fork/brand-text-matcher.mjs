import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function groupBrandEntries(entries) {
	const byFile = new Map();
	for (const entry of entries) {
		const group = byFile.get(entry.file) ?? [];
		group.push(entry);
		byFile.set(entry.file, group);
	}
	return byFile;
}

// Applies every matching entry in order; a single drifted entry is reported as
// a miss without dropping the entries in the same file that still match.
export function applyBrandEntries(source, file, group) {
	let output = source;
	let changed = false;
	const misses = [];
	for (const { from, to, count } of group) {
		const parts = output.split(from);
		const found = parts.length - 1;
		if (found !== count) {
			misses.push(`${file}: ${JSON.stringify(from)} expected ${count}, found ${found}`);
		} else {
			output = parts.join(to);
			changed = true;
		}
	}
	return { output, changed, misses };
}

export function findBrandTextMisses(frontendDir) {
	const tablePath = resolve(frontendDir, "src/renderer/fork/brand-text.json");
	if (!existsSync(tablePath)) return { misses: [], entryCount: 0, fileCount: 0 };
	const entries = JSON.parse(readFileSync(tablePath, "utf8"));
	const byFile = groupBrandEntries(entries);
	const misses = [];
	for (const [file, group] of byFile) {
		const fullPath = resolve(frontendDir, file);
		if (!existsSync(fullPath)) {
			misses.push(`${file}: file missing`);
			continue;
		}
		const source = readFileSync(fullPath, "utf8");
		const result = applyBrandEntries(source, file, group);
		misses.push(...result.misses);
	}
	return { misses, entryCount: entries.length, fileCount: byFile.size };
}
