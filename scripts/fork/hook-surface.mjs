#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = fileURLToPath(new URL("../../", import.meta.url));

export function parseRegistry(markdown) {
	const files = new Set();
	for (const line of markdown.split(/\r?\n/)) {
		const match = line.match(/^\|\s*`([^`]+)`\s*\|/);
		if (match) files.add(match[1].trim());
	}
	return files;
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

export function checkHookSurface(registered, rows) {
	const missing = rows.filter((row) => !registered.has(row.file)).map((row) => row.file);
	const changedSet = new Set(rows.map((row) => row.file));
	const stale = [...registered].filter((file) => !changedSet.has(file)).sort();
	let totalAdded = 0;
	let totalDeleted = 0;
	for (const row of rows) {
		totalAdded += row.added;
		totalDeleted += row.deleted;
	}
	return { missing, stale, totalAdded, totalDeleted, count: rows.length };
}

export function runHookSurface(options = {}) {
	const root = options.root ?? defaultRoot;
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
	const base = options.base ?? git("merge-base", "HEAD", "upstream/main").trim();
	const numstat = git("-c", "core.quotePath=false", "diff", "--no-renames", "--numstat", "--diff-filter=DM", base);
	const rows = parseNumstat(numstat);
	const registryText = readFileSync(resolve(root, "FORK-HOOKS.md"), "utf8");
	const registered = parseRegistry(registryText);
	const summary = checkHookSurface(registered, rows);
	return { base, rows, ...summary };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const baseIndex = process.argv.indexOf("--base");
	const base = baseIndex !== -1 ? process.argv[baseIndex + 1] : undefined;
	const result = runHookSurface({ base });
	for (const row of result.rows) {
		const delta = row.binary ? "binary" : `+${row.added}/-${row.deleted}`;
		const marker = result.missing.includes(row.file) ? " [UNREGISTERED]" : "";
		console.log(`  ${delta.padEnd(14)} ${row.file}${marker}`);
	}
	console.log(
		`hook-surface: ${result.count} upstream files touched (+${result.totalAdded}/-${result.totalDeleted}) against ${result.base.slice(0, 9)}`,
	);
	if (result.stale.length > 0) {
		console.warn(`hook-surface: ${result.stale.length} registered file(s) currently match upstream: ${result.stale.join(", ")}`);
	}
	if (result.missing.length > 0) {
		console.error(`hook-surface: ${result.missing.length} unregistered upstream file(s):\n  ${result.missing.join("\n  ")}`);
		process.exit(1);
	}
}
