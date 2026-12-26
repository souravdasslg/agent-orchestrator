#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { filesMatchingUpstream, gitIn, resolveRepoRoot, resolveUpstreamBase } from "./git-base.mjs";

export const GENERATED_FILES = new Set([
	"backend/internal/httpd/apispec/openapi.yaml",
	"backend/internal/storage/sqlite/gen/models.go",
	"bun.lock",
	"frontend/acp-runtime/bun.lock",
	"frontend/acp-runtime/package-lock.json",
	"frontend/bun.lock",
	"frontend/package-lock.json",
	"frontend/src/api/schema.ts",
	"frontend/src/docs/bun.lock",
	"frontend/src/docs/package-lock.json",
	"frontend/src/renderer/routeTree.gen.ts",
	"go.work.sum",
	"package-lock.json",
	"packages/cloud-client/bun.lock",
	"packages/cloud-client/package-lock.json",
	"packages/cloud-client/src/schema.ts",
	"packages/mobile/bun.lock",
	"packages/mobile/package-lock.json",
	"packages/product-ui/bun.lock",
	"packages/product-ui/package-lock.json",
	"scripts/bun.lock",
	"scripts/package-lock.json",
]);

export function parseRegistryEntries(markdown) {
	const entries = new Map();
	for (const line of markdown.split(/\r?\n/)) {
		const match = line.match(/^\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/);
		if (match) {
			entries.set(match[1].trim(), { purpose: match[2].trim(), lines: match[3].trim() });
		}
	}
	return entries;
}

export function parseRegistry(markdown) {
	return new Set(parseRegistryEntries(markdown).keys());
}

export function parseNumstat(output) {
	const rows = [];
	for (const line of output.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const [rawAdd, rawDel, ...rest] = line.split("\t");
		const file = rest.join("\t");
		rows.push({
			file,
			added: rawAdd === "-" ? 0 : Number.parseInt(rawAdd, 10),
			deleted: rawDel === "-" ? 0 : Number.parseInt(rawDel, 10),
			binary: rawAdd === "-",
		});
	}
	return rows;
}

export function formatDelta(row) {
	return row.binary ? "binary" : `+${row.added}/-${row.deleted}`;
}

export function checkHookSurface(registered, rows, registeredEntries = null) {
	const missing = rows.filter((row) => !registered.has(row.file)).map((row) => row.file);
	const changedSet = new Set(rows.map((row) => row.file));
	const stale = [...registered].filter((file) => !changedSet.has(file)).sort();
	const countMismatches = [];
	let hookAdded = 0;
	let hookDeleted = 0;
	let hookCount = 0;
	let generatedAdded = 0;
	let generatedDeleted = 0;
	let generatedCount = 0;

	for (const row of rows) {
		if (GENERATED_FILES.has(row.file)) {
			generatedAdded += row.added;
			generatedDeleted += row.deleted;
			generatedCount += 1;
		} else {
			hookAdded += row.added;
			hookDeleted += row.deleted;
			hookCount += 1;
		}
		if (registeredEntries?.has(row.file)) {
			const recorded = registeredEntries.get(row.file).lines;
			const actual = formatDelta(row);
			if (recorded !== actual) {
				countMismatches.push({ file: row.file, recorded, actual });
			}
		}
	}

	return {
		missing,
		stale,
		countMismatches,
		totalAdded: hookAdded + generatedAdded,
		totalDeleted: hookDeleted + generatedDeleted,
		hookAdded,
		hookDeleted,
		hookCount,
		generatedAdded,
		generatedDeleted,
		generatedCount,
		count: rows.length,
	};
}

export function updateHookRegistryLines(markdown, rows) {
	const byFile = new Map(rows.map((r) => [r.file, formatDelta(r)]));
	return markdown
		.split(/\r?\n/)
		.map((line) => {
			const match = line.match(/^(\|\s*`([^`]+)`\s*\|\s*[^|]+?\s*\|\s*)([^|]+?)(\s*\|.*)$/);
			if (!match || !byFile.has(match[2].trim())) return line;
			return `${match[1]}${byFile.get(match[2].trim())}${match[4]}`;
		})
		.join("\n");
}

export function runHookSurface(options = {}) {
	const root = resolveRepoRoot(options.root);
	const base = resolveUpstreamBase(root, options.base);
	const numstat = gitIn(root, ["-c", "core.quotePath=false", "diff", "--no-renames", "--numstat", "--diff-filter=DM", base]);
	const rawRows = parseNumstat(numstat);
	// Files whose working-tree blob equals upstream/main are cherry-picked upstream
	// hotfixes rather than fork hooks.
	const matching = filesMatchingUpstream(root, rawRows.map((row) => row.file), options.upstreamRef);
	const rows = rawRows.filter((row) => !matching.has(row.file));
	const registryPath = resolve(root, "FORK-HOOKS.md");
	const registryText = readFileSync(registryPath, "utf8");
	const registeredEntries = parseRegistryEntries(registryText);
	const registered = new Set(registeredEntries.keys());
	const summary = checkHookSurface(registered, rows, registeredEntries);
	return { root, base, rows, registryPath, registryText, ...summary };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const argVal = (flag) => {
		const idx = process.argv.indexOf(flag);
		return idx !== -1 ? process.argv[idx + 1] : undefined;
	};
	const updateLines = process.argv.includes("--update-lines");
	const checkCounts = !process.argv.includes("--no-count-check");
	const result = runHookSurface({ root: argVal("--root"), base: argVal("--base") });

	if (updateLines) {
		const updated = updateHookRegistryLines(result.registryText, result.rows);
		writeFileSync(result.registryPath, updated);
		console.log(`hook-surface: updated line counts in ${result.registryPath}`);
		process.exit(0);
	}

	for (const row of result.rows) {
		const delta = formatDelta(row);
		const tag = GENERATED_FILES.has(row.file) ? " [generated]" : "";
		const marker = result.missing.includes(row.file) ? " [UNREGISTERED]" : "";
		console.log(`  ${delta.padEnd(14)} ${row.file}${tag}${marker}`);
	}
	console.log(
		`hook-surface: ${result.hookCount} hooked files (+${result.hookAdded}/-${result.hookDeleted}), ${result.generatedCount} generated files (+${result.generatedAdded}/-${result.generatedDeleted}) against ${result.base.slice(0, 9)}`,
	);
	if (result.stale.length > 0) {
		console.warn(`hook-surface: ${result.stale.length} registered file(s) currently match upstream: ${result.stale.join(", ")}`);
	}
	let failed = false;
	if (result.missing.length > 0) {
		console.error(`hook-surface: ${result.missing.length} unregistered upstream file(s):\n  ${result.missing.join("\n  ")}`);
		failed = true;
	}
	if (checkCounts && result.countMismatches.length > 0) {
		console.error(
			`hook-surface: ${result.countMismatches.length} stale line count(s) in FORK-HOOKS.md (run --update-lines):\n  ${result.countMismatches
				.map((m) => `${m.file}: recorded ${m.recorded}, actual ${m.actual}`)
				.join("\n  ")}`,
		);
		failed = true;
	}
	if (failed) process.exit(1);
}
