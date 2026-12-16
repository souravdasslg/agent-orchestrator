#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const entryPattern = /^\s*(\d+)\s*:\s*"[^"]+"\s*,/;

export function resolveLedgerConflicts(source) {
	const conflictRegex = /^<<<<<<<[^\n]*\n([\s\S]*?)^=======\n([\s\S]*?)^>>>>>>>[^\n]*(?:\n|$)/gm;
	let count = 0;
	const resolved = source.replace(conflictRegex, (_match, ours, theirs) => {
		count += 1;
		const lines = [...ours.split(/\r?\n/), ...theirs.split(/\r?\n/)].filter((l) => l.trim().length > 0);
		const byVersion = new Map();
		const other = [];
		for (const line of lines) {
			const m = line.match(entryPattern);
			if (m) {
				const version = BigInt(m[1]);
				if (!byVersion.has(version)) byVersion.set(version, line);
			} else {
				if (!other.includes(line)) other.push(line);
			}
		}
		const sorted = [...byVersion.entries()]
			.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
			.map(([, line]) => line);
		return `${[...other, ...sorted].join("\n")}\n`;
	});
	return { resolved, count };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const target = process.argv[2] ?? "backend/internal/storage/sqlite/migrate_burned_versions_test.go";
	const source = readFileSync(target, "utf8");
	const { resolved, count } = resolveLedgerConflicts(source);
	if (count > 0) {
		writeFileSync(target, resolved);
		execFileSync("gofmt", ["-w", target], { stdio: "inherit" });
	}
	console.log(`resolve-ledger: ${count} conflict block(s) resolved in ${target}`);
}
