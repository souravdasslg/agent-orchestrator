#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontendDir = resolve(root, "frontend");
const env = { ...process.env, npm_config_offline: "true", GOPROXY: "off" };
const replay = process.argv.includes("--replay");

function run(cmd, args, cwd = root) {
	execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
}

function checkBrandTextTable() {
	const entries = JSON.parse(readFileSync(resolve(frontendDir, "src/renderer/fork/brand-text.json"), "utf8"));
	const misses = [];
	const byFile = new Map();
	for (const entry of entries) {
		const group = byFile.get(entry.file) ?? [];
		group.push(entry);
		byFile.set(entry.file, group);
	}
	for (const [file, group] of byFile) {
		let content = readFileSync(resolve(frontendDir, file), "utf8");
		for (const { from, to, count } of group) {
			const parts = content.split(from);
			const found = parts.length - 1;
			if (found !== count) {
				misses.push(`${file}: ${JSON.stringify(from)} expected ${count}, found ${found}`);
			} else {
				content = parts.join(to);
			}
		}
	}
	if (misses.length > 0) {
		console.error(`brand-text check failed:\n  ${misses.join("\n  ")}`);
		process.exit(1);
	}
	console.log(`brand-text: ${entries.length} entry(ies) verified across ${byFile.size} file(s)`);
}

run(process.execPath, [resolve(root, "scripts/fork/hook-surface.mjs")]);
run(process.execPath, [resolve(root, "scripts/fork/split-locales.mjs"), "--check"]);
run(process.execPath, [resolve(root, "scripts/fork/brand-locales.mjs"), "--check"]);
checkBrandTextTable();
run("npx", ["--no-install", "vitest", "run", "src/renderer/fork"], frontendDir);
if (replay) {
	run(process.execPath, [resolve(root, "scripts/fork/sync-replay.test.mjs")]);
}
