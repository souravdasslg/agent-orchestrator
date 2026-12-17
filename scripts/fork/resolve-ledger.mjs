#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const entryPattern = /^\s*(\d+)\s*:\s*"([^"]+)"\s*,/;

function collectEntries(block) {
	const items = [];
	let pendingComments = [];
	for (const line of block.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const m = line.match(entryPattern);
		if (m) {
			items.push({ version: BigInt(m[1]), filename: m[2], line, comments: pendingComments });
			pendingComments = [];
		} else {
			pendingComments.push(line);
		}
	}
	return { items, trailing: pendingComments };
}

export function resolveLedgerConflicts(source) {
	const conflictRegex = /^<<<<<<<[^\n]*\n([\s\S]*?)^(?:\|\|\|\|\|\|\|[^\n]*\n[\s\S]*?)?^=======\n([\s\S]*?)^>>>>>>>[^\n]*(?:\n|$)/gm;
	let count = 0;
	const resolved = source.replace(conflictRegex, (_match, ours, theirs) => {
		count += 1;
		const left = collectEntries(ours);
		const right = collectEntries(theirs);
		const byVersion = new Map();
		for (const item of [...left.items, ...right.items]) {
			const existing = byVersion.get(item.version);
			if (existing) {
				if (existing.filename !== item.filename) {
					throw new Error(`Migration version ${item.version} conflicts: "${existing.filename}" vs "${item.filename}"`);
				}
				if (existing.comments.length === 0 && item.comments.length > 0) {
					existing.comments = item.comments;
				}
			} else {
				byVersion.set(item.version, { ...item });
			}
		}
		const sorted = [...byVersion.values()].sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : 0));
		const out = [];
		for (const item of sorted) {
			out.push(...item.comments, item.line);
		}
		for (const line of [...left.trailing, ...right.trailing]) {
			if (!out.includes(line)) out.push(line);
		}
		return `${out.join("\n")}\n`;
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
