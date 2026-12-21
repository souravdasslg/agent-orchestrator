#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findBrandTextMisses } from "./brand-text-matcher.mjs";
import { resolveRepoRoot } from "./git-base.mjs";

const toolRoot = fileURLToPath(new URL("../../", import.meta.url));
const env = { ...process.env, npm_config_offline: "true", GOPROXY: "off" };

export { findBrandTextMisses };

function run(cmd, args, cwd) {
	execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const argVal = (flag) => {
		const idx = process.argv.indexOf(flag);
		return idx !== -1 ? process.argv[idx + 1] : undefined;
	};
	const root = resolveRepoRoot(argVal("--root"));
	const base = argVal("--base");
	const noCountCheck = process.argv.includes("--no-count-check");
	const replay = process.argv.includes("--replay");
	const frontendDir = resolve(root, "frontend");

	const hookArgs = [resolve(toolRoot, "scripts/fork/hook-surface.mjs"), "--root", root];
	if (base) hookArgs.push("--base", base);
	if (noCountCheck) hookArgs.push("--no-count-check");
	run(process.execPath, hookArgs, root);

	const splitArgs = [resolve(toolRoot, "scripts/fork/split-locales.mjs"), "--check", "--root", root];
	if (base) splitArgs.push("--base", base);
	run(process.execPath, splitArgs, root);

	run(process.execPath, [resolve(toolRoot, "scripts/fork/brand-locales.mjs"), "--check"], root);

	const { misses, entryCount, fileCount } = findBrandTextMisses(frontendDir);
	if (misses.length > 0) {
		console.error(`brand-text check failed:\n  ${misses.join("\n  ")}`);
		process.exit(1);
	}
	console.log(`brand-text: ${entryCount} entry(ies) verified across ${fileCount} file(s)`);

	const nodeTests = readdirSync(resolve(root, "scripts/fork"))
		.filter((name) => name.endsWith(".test.mjs") && name !== "sync-replay.test.mjs")
		.sort()
		.map((name) => resolve(root, "scripts/fork", name));
	if (nodeTests.length > 0) {
		run(process.execPath, process.versions.bun ? ["test", ...nodeTests] : ["--test", ...nodeTests], root);
	}

	run("bun", ["run", "vitest", "run", "src/renderer/fork"], frontendDir);
	if (replay) {
		run(process.execPath, [resolve(toolRoot, "scripts/fork/sync-replay.test.mjs")], root);
	}
}
