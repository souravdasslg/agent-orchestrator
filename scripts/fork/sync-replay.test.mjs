#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRegistry } from "./hook-surface.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const syncScript = resolve(repoRoot, "scripts/fork/sync-upstream.sh");
const hooksRegistry = parseRegistry(readFileSync(resolve(repoRoot, "FORK-HOOKS.md"), "utf8"));

const BASE_SHA = "69b063e06";
const UPSTREAM_SHA = "c16745b64";
const EXPECTED_MERGE = "42ce1b59c";

const tmpRoot = mkdtempSync(resolve(tmpdir(), "bhq-sync-replay-"));
const cloneDir = resolve(tmpRoot, "repo");

function git(args, cwd = cloneDir, allowFail = false) {
	try {
		return execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			env: {
				...process.env,
				GIT_CONFIG_COUNT: "1",
				GIT_CONFIG_KEY_0: "commit.gpgsign",
				GIT_CONFIG_VALUE_0: "false",
			},
			maxBuffer: 1024 * 1024 * 32,
		}).trim();
	} catch (error) {
		if (allowFail) return { status: error.status ?? 1, stdout: error.stdout?.toString() ?? "", stderr: error.stderr?.toString() ?? "" };
		throw error;
	}
}

function runSync(extraArgs, cwd = cloneDir) {
	try {
		const stdout = execFileSync("bash", [syncScript, ...extraArgs], {
			cwd,
			encoding: "utf8",
			env: { ...process.env, GOPROXY: "off", npm_config_offline: "true" },
			maxBuffer: 1024 * 1024 * 32,
		});
		return { status: 0, stdout, stderr: "" };
	} catch (error) {
		return {
			status: error.status ?? 1,
			stdout: error.stdout?.toString() ?? "",
			stderr: error.stderr?.toString() ?? "",
		};
	}
}

try {
	console.log(`replay: cloning shared test repo in ${cloneDir}`);
	execFileSync("git", ["clone", "--shared", "--no-checkout", repoRoot, cloneDir], { stdio: "pipe" });
	git(["config", "user.name", "Replay Test"]);
	git(["config", "user.email", "replay@example.invalid"]);
	git(["config", "commit.gpgsign", "false"]);

	// Create a branch at BASE_SHA with fork keys moved into the locale overlay
	// so upstream locale files equal the merge base of BASE_SHA and UPSTREAM_SHA.
	const baseMb = git(["merge-base", BASE_SHA, UPSTREAM_SHA]);
	git(["checkout", "-b", "base-with-overlay", BASE_SHA]);
	const i18nDir = "frontend/src/renderer/i18n";
	mkdirSync(resolve(cloneDir, i18nDir, "fork"), { recursive: true });
	for (const name of readdirSync(resolve(cloneDir, i18nDir)).filter((f) => f.endsWith(".json"))) {
		const rel = `${i18nDir}/${name}`;
		const upstreamText = git(["show", `${baseMb}:${rel}`]);
		const upstreamObj = JSON.parse(upstreamText);
		const forkObj = JSON.parse(readFileSync(resolve(cloneDir, rel), "utf8"));
		const overlay = {};
		for (const [k, v] of Object.entries(forkObj)) {
			if (!Object.hasOwn(upstreamObj, k)) overlay[k] = v;
		}
		writeFileSync(resolve(cloneDir, rel), `${upstreamText}\n`.replace(/\n\n$/, "\n"));
		writeFileSync(resolve(cloneDir, i18nDir, "fork", name), `${JSON.stringify(overlay, null, "\t")}\n`);
	}
	git(["add", i18nDir]);
	git(["commit", "-m", "apply locale overlay for replay test"]);
	const overlayBaseSha = git(["rev-parse", "HEAD"]);

	// Run 1: no rerere training.
	console.log("replay: run 1 (no rerere training, with locale overlay)");
	const report1 = resolve(tmpRoot, "report-run1.md");
	const res1 = runSync([
		"--in-place",
		"--base",
		overlayBaseSha,
		"--upstream",
		UPSTREAM_SHA,
		"--no-fetch",
		"--no-checks",
		"--no-train",
		"--branch",
		"sync/replay-1",
		"--report",
		report1,
	]);
	assert.equal(res1.status, 2, `Expected unresolved hook conflicts (exit 2), got ${res1.status}:\n${res1.stdout}\n${res1.stderr}`);

	const unresolved1 = git(["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
	assert.ok(unresolved1.length > 0, "Expected hooked files in conflict on un-trained run");

	// Check 1: generated files and ledger resolved cleanly and match EXPECTED_MERGE.
	for (const autoFile of [
		"backend/internal/storage/sqlite/migrate_burned_versions_test.go",
		"backend/internal/httpd/apispec/openapi.yaml",
		"frontend/src/api/schema.ts",
		"frontend/src/renderer/routeTree.gen.ts",
	]) {
		assert.ok(!unresolved1.includes(autoFile), `${autoFile} should have auto-resolved`);
		const actual = readFileSync(resolve(cloneDir, autoFile), "utf8");
		let expected = git(["show", `${EXPECTED_MERGE}:${autoFile}`]);
		if (autoFile.endsWith(".go")) {
			expected = execFileSync("gofmt", [], { input: expected, encoding: "utf8" });
		}
		assert.equal(actual.trimEnd(), expected.trimEnd(), `${autoFile} does not match ${EXPECTED_MERGE}`);
	}
	assert.ok(!unresolved1.includes("frontend/package-lock.json"), "frontend/package-lock.json should have auto-resolved");

	// Check 2: zero locale files conflicted.
	const localeConflicts = unresolved1.filter((f) => /^frontend\/src\/renderer\/i18n\/[^/]+\.json$/.test(f));
	assert.deepEqual(localeConflicts, [], `Locale files should not conflict: ${localeConflicts.join(", ")}`);

	// Check 3: every file left in conflict is a registered hooked file, and listed in the report.
	const reportText1 = readFileSync(report1, "utf8");
	for (const f of unresolved1) {
		assert.ok(hooksRegistry.has(f), `Conflicted file ${f} is not registered in FORK-HOOKS.md`);
		assert.ok(reportText1.includes(`\`${f}\``), `Report missing conflicted file ${f}`);
	}
	console.log(`replay: run 1 verified (${unresolved1.length} hooked files left in conflict, 0 locale/generated/ledger conflicts)`);

	// Reset working tree for run 2.
	git(["merge", "--abort"]);
	git(["checkout", BASE_SHA]);
	git(["branch", "-D", "sync/replay-1"]);

	// Run 2: train rerere from EXPECTED_MERGE (42ce1b59c) and replay BASE_SHA + UPSTREAM_SHA.
	console.log("replay: run 2 (rerere trained from 42ce1b59c)");
	const report2 = resolve(tmpRoot, "report-run2.md");
	const res2 = runSync([
		"--in-place",
		"--base",
		BASE_SHA,
		"--upstream",
		UPSTREAM_SHA,
		"--no-fetch",
		"--no-checks",
		"--train-commit",
		EXPECTED_MERGE,
		"--branch",
		"sync/replay-2",
		"--report",
		report2,
	]);
	assert.equal(res2.status, 0, `Expected clean merge with rerere trained (exit 0), got ${res2.status}:\n${res2.stdout}\n${res2.stderr}`);
	const unresolved2 = git(["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
	assert.deepEqual(unresolved2, [], `Expected 0 unresolved files after rerere training, got: ${unresolved2.join(", ")}`);
	const reportText2 = readFileSync(report2, "utf8");
	assert.ok(reportText2.includes("auto-resolved (git rerere)"), "Run 2 report must record git rerere resolutions");
	console.log("replay: run 2 verified (0 conflicts remaining after rerere training, rerere logged in report)");

	// Reset and verify --dry-run leaves no branch behind.
	git(["merge", "--abort"]);
	git(["checkout", BASE_SHA]);
	git(["branch", "-D", "sync/replay-2"]);
	const branchesBefore = git(["branch", "--list"]);
	const reportDry = resolve(tmpRoot, "report-dry.md");
	const resDry = runSync([
		"--dry-run",
		"--base",
		BASE_SHA,
		"--upstream",
		UPSTREAM_SHA,
		"--no-fetch",
		"--no-checks",
		"--no-train",
		"--report",
		reportDry,
	]);
	assert.equal(resDry.status, 0, `Dry run with trained rerere should exit 0, got ${resDry.status}`);
	const branchesAfter = git(["branch", "--list"]);
	assert.equal(branchesAfter, branchesBefore, "--dry-run must not leave a branch behind");
	assert.ok(readFileSync(reportDry, "utf8").includes("# Upstream sync report"), "Dry run must write report");
	console.log("replay: dry-run verified (no branch left behind)");

	// Run 3: checks ON against a clean merge using MERGE_HEAD (proving hook-surface & split-locales pass mid-merge).
	console.log("replay: run 3 (checks ON mid-merge against MERGE_HEAD + dirty-tree refusal)");
	const miniDir = resolve(tmpRoot, "mini");
	mkdirSync(miniDir, { recursive: true });
	git(["init", "-b", "main"], miniDir);
	git(["config", "user.name", "Replay Test"], miniDir);
	git(["config", "user.email", "replay@example.invalid"], miniDir);
	git(["config", "commit.gpgsign", "false"], miniDir);
	mkdirSync(resolve(miniDir, "backend"), { recursive: true });
	writeFileSync(resolve(miniDir, "backend/go.mod"), "module example.invalid/mini\n\ngo 1.24\n");
	writeFileSync(resolve(miniDir, "backend/main.go"), "package main\nfunc main() {}\n");
	writeFileSync(resolve(miniDir, "upstream.txt"), "v1\n");
	writeFileSync(resolve(miniDir, "hooked.txt"), "base\n");
	git(["add", "."], miniDir);
	git(["commit", "-m", "base"], miniDir);
	const baseMini = git(["rev-parse", "HEAD"], miniDir);

	// Upstream commit edits an unhooked upstream file
	git(["checkout", "-b", "upstream-main"], miniDir);
	writeFileSync(resolve(miniDir, "upstream.txt"), "v2\n");
	git(["add", "upstream.txt"], miniDir);
	git(["commit", "-m", "fix: upstream change (#500)"], miniDir);
	const upstreamMini = git(["rev-parse", "HEAD"], miniDir);
	git(["update-ref", "refs/remotes/upstream/main", upstreamMini], miniDir);

	// Fork commit hooks hooked.txt and registers it
	git(["checkout", "main"], miniDir);
	writeFileSync(resolve(miniDir, "hooked.txt"), "base\nfork hook\n");
	writeFileSync(resolve(miniDir, "FORK-HOOKS.md"), "| File | Purpose | Lines |\n|---|---|---|\n| `hooked.txt` | fork hook | +1/-0 |\n");
	git(["add", "."], miniDir);
	git(["commit", "-m", "feat: fork hook"], miniDir);

	// Dirty tree must fail with exit 70 on --in-place
	writeFileSync(resolve(miniDir, "dirty.txt"), "dirty\n");
	const dirtyRes = runSync(["--in-place", "--base", "main", "--upstream", upstreamMini, "--no-fetch", "--no-train"], miniDir);
	assert.equal(dirtyRes.status, 70, `Expected exit 70 on dirty tree, got ${dirtyRes.status}`);
	rmSync(resolve(miniDir, "dirty.txt"));

	// Clean merge with checks ON must exit 0 and pass mid-merge hook-surface against MERGE_HEAD
	const reportMini = resolve(tmpRoot, "report-mini.md");
	const resMini = runSync(
		["--in-place", "--base", "main", "--upstream", upstreamMini, "--no-fetch", "--no-train", "--branch", "sync/mini", "--report", reportMini],
		miniDir,
	);
	assert.equal(resMini.status, 0, `Expected exit 0 with checks ON, got ${resMini.status}:\n${resMini.stdout}\n${resMini.stderr}`);
	const hookRes = execFileSync(process.execPath, [resolve(repoRoot, "scripts/fork/hook-surface.mjs"), "--root", miniDir], {
		cwd: miniDir,
		encoding: "utf8",
	});
	assert.ok(hookRes.includes("1 hooked files"), `Expected mid-merge hook-surface to see 1 hooked file, got:\n${hookRes}`);
	console.log("replay: run 3 verified (checks ON mid-merge + dirty-tree exit 70)");
} finally {
	rmSync(tmpRoot, { recursive: true, force: true });
}
