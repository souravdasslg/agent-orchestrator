#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontendDir = resolve(root, "frontend");
const env = { ...process.env, npm_config_offline: "true", GOPROXY: "off" };

export function findBrandTextMisses(targetFrontendDir = frontendDir) {
	const tablePath = resolve(targetFrontendDir, "src/renderer/fork/brand-text.json");
	if (!existsSync(tablePath)) return { misses: [], entryCount: 0, fileCount: 0 };
	const entries = JSON.parse(readFileSync(tablePath, "utf8"));
	const misses = [];
	const byFile = new Map();
	for (const entry of entries) {
		const group = byFile.get(entry.file) ?? [];
		group.push(entry);
		byFile.set(entry.file, group);
	}
	for (const [file, group] of byFile) {
		const fullPath = resolve(targetFrontendDir, file);
		if (!existsSync(fullPath)) {
			misses.push(`${file}: file missing`);
			continue;
		}
		let content = readFileSync(fullPath, "utf8");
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
	return { misses, entryCount: entries.length, fileCount: byFile.size };
}

function run(cmd, args, cwd = root) {
	execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const replay = process.argv.includes("--replay");
	run(process.execPath, [resolve(root, "scripts/fork/hook-surface.mjs")]);
	run(process.execPath, [resolve(root, "scripts/fork/split-locales.mjs"), "--check"]);
	run(process.execPath, [resolve(root, "scripts/fork/brand-locales.mjs"), "--check"]);
	const { misses, entryCount, fileCount } = findBrandTextMisses(frontendDir);
	if (misses.length > 0) {
		console.error(`brand-text check failed:\n  ${misses.join("\n  ")}`);
		process.exit(1);
	}
	console.log(`brand-text: ${entryCount} entry(ies) verified across ${fileCount} file(s)`);
	run("npx", ["--no-install", "vitest", "run", "src/renderer/fork"], frontendDir);
	if (replay) {
		run(process.execPath, [resolve(root, "scripts/fork/sync-replay.test.mjs")]);
	}
}
