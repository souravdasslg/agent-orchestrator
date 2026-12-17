import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkHookSurface, parseNumstat, parseRegistryEntries, runHookSurface } from "./hook-surface.mjs";
import { resolveLedgerConflicts } from "./resolve-ledger.mjs";
import { analyzeStableTag, formatStableIssue, listStableTags, matchRiskWords } from "./stable-alert.mjs";
import { buildSyncReport, classifyCommitType, extractPrNumbers } from "./sync-report.mjs";
import { assertNoConflicts, publishSyncResult, truncateBody } from "./workflow-sync.mjs";
import { publishStableAlerts } from "./workflow-stable-alert.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const yamlMod = await import(pathToFileURL(resolve(root, "frontend/node_modules/js-yaml/dist/js-yaml.mjs")).href);
const yaml = yamlMod.default ?? yamlMod;

test("hook-surface parses registry lines, flags missing/stale counts, and separates generated files", () => {
	const entries = parseRegistryEntries(
		[
			"| File | Purpose | Lines |",
			"|---|---|---|",
			"| `README.md` | Fork notice | +2/-0 |",
			"| `frontend/src/api/schema.ts` | Generated schema | +10/-5 |",
		].join("\n"),
	);
	const rows = parseNumstat("3\t0\tREADME.md\n10\t5\tfrontend/src/api/schema.ts\n5\t1\tfrontend/src/unlisted.ts\n");
	const result = checkHookSurface(new Set(entries.keys()), rows, entries);
	assert.deepEqual(result.missing, ["frontend/src/unlisted.ts"]);
	assert.equal(result.hookCount, 2);
	assert.equal(result.generatedCount, 1);
	assert.deepEqual(result.countMismatches, [{ file: "README.md", recorded: "+2/-0", actual: "+3/-0" }]);
});

test("hook-surface verifies every edited upstream file and line count in FORK-HOOKS.md", () => {
	const result = runHookSurface({ root });
	assert.deepEqual(result.missing, []);
	assert.deepEqual(result.countMismatches, []);
	assert.ok(result.hookCount > 0);
});

test("resolve-ledger unions migrations in numeric order and keeps comments anchored", () => {
	const input = [
		"var shippedMigrations = map[int64]string{",
		"<<<<<<< HEAD",
		'\t20261208040937534: "20261208040937534_crew.sql", // Fork',
		"\t// Note on crew jobs",
		'\t20261209100840264: "20261209100840264_crew_jobs.sql", // Fork',
		"=======",
		'\t20261208094931183: "20261208094931183_session_owner.sql",',
		">>>>>>> upstream/main",
		"}",
	].join("\n");
	const { resolved, count } = resolveLedgerConflicts(input);
	assert.equal(count, 1);
	assert.ok(!resolved.includes("<<<<<<<"));
	const i1 = resolved.indexOf("20261208040937534");
	const i2 = resolved.indexOf("20261208094931183");
	const iComment = resolved.indexOf("// Note on crew jobs");
	const i3 = resolved.indexOf("20261209100840264");
	assert.ok(i1 < i2 && i2 < iComment && iComment < i3);
});

test("stable-alert matches inflected risk words and uses backtick-quoted subjects", () => {
	for (const [subject, expected] of [
		["fix: bypass-permissions check (#8682)", "permission"],
		["fix: macOS permissions dialog (#8321)", "permission"],
		["fix: crashing the main process (#9383)", "crash"],
		["fix: daemon crashes on resume (#9223)", "crash"],
		["fix: refresh agent tokens (#8921)", "token"],
		["fix: fail-closed sandbox guard (#101)", "fail closed"],
		["fix: prevent memory leaks in OAuth webhook (#102)", "leak"],
	]) {
		const matched = matchRiskWords(subject);
		assert.ok(matched.includes(expected), `${subject} -> ${matched.join(", ")}`);
	}
	assert.ok(matchRiskWords("fix: prevent memory leaks in OAuth webhook (#102)").includes("auth"));
	assert.ok(matchRiskWords("fix: prevent memory leaks in OAuth webhook (#102)").includes("webhook"));

	const md = buildSyncReport({
		date: "2026-12-17",
		baseSha: "111111111111",
		upstreamSha: "222222222222",
		commits: [{ sha: "aaaa111111", subject: "fix: ping @shadcn/lint (#42)" }],
		hookedCommits: [],
		stableMatches: [{ tag: "v0.16.0", pr: "42", subject: "fix: ping @shadcn/lint (#42)" }],
		resolutions: [],
		unresolved: [],
		checks: [],
		brandMisses: [],
		localeIssues: [],
		hookSurfaceSummary: "ok",
	});
	assert.equal(classifyCommitType("feat!: new API"), "feat");
	assert.deepEqual(extractPrNumbers("fix (#101) (#202)"), ["101", "202"]);
	assert.ok(md.includes("`fix: ping @shadcn/lint (#42)`"));
});

test("GitHub workflows enforce exact repository guards, minimal permissions, concurrency, and credential isolation", () => {
	const syncRaw = readFileSync(resolve(root, ".github/workflows/fork-sync.yml"), "utf8");
	const syncDoc = yaml.load(syncRaw);
	assert.deepEqual(syncDoc.permissions, {});
	assert.equal(syncDoc.concurrency.group, "fork-sync");
	assert.equal(syncDoc.jobs.sync.if, "github.repository == 'souravdasslg/agent-orchestrator'");
	assert.ok(syncRaw.includes("persist-credentials: false"));
	assert.ok(syncRaw.includes("./.github/actions/setup-go-cached"));
	assert.ok(!/gh\s+pr\s+merge/.test(syncRaw));

	const alertRaw = readFileSync(resolve(root, ".github/workflows/fork-stable-alert.yml"), "utf8");
	const alertDoc = yaml.load(alertRaw);
	assert.equal(alertDoc.concurrency.group, "fork-stable-alert");
	assert.equal(alertDoc.jobs["stable-alert"].if, "github.repository == 'souravdasslg/agent-orchestrator'");

	const lbRaw = readFileSync(resolve(root, ".github/workflows/pr-review-leaderboard.yml"), "utf8");
	const lbDoc = yaml.load(lbRaw);
	assert.equal(lbDoc.jobs.leaderboard.if, "github.repository == 'OrchestratorInc/agent-orchestrator'");
});

test("workflow-sync and workflow-stable-alert work against a fake gh binary and refuse conflict markers", () => {
	const dir = mkdtempSync(resolve(tmpdir(), "bhq-wf-test-"));
	const binDir = resolve(dir, "bin");
	const repoDir = resolve(dir, "repo");
	const callsLog = resolve(dir, "gh-calls.log");
	mkdirSync(binDir, { recursive: true });
	mkdirSync(repoDir, { recursive: true });

	const fakeGh = resolve(binDir, "gh");
	writeFileSync(
		fakeGh,
		`#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(callsLog)}, JSON.stringify(args) + "\\n");
if (args[0] === "issue" && args[1] === "list") {
  console.log("[]");
} else if (args[0] === "pr" && args[1] === "list") {
  console.log(JSON.stringify([{ number: 77, headRefName: "sync/2026-12-16" }]));
}
`,
	);
	chmodSync(fakeGh, 0o755);

	const git = (...args) =>
		execFileSync("git", args, {
			cwd: repoDir,
			encoding: "utf8",
			env: { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false" },
		}).trim();

	try {
		const bareRemote = resolve(dir, "origin.git");
		execFileSync("git", ["init", "--bare", bareRemote], { stdio: "pipe" });
		git("init", "-b", "main");
		git("config", "user.name", "Test");
		git("config", "user.email", "test@example.invalid");
		git("remote", "add", "origin", bareRemote);
		writeFileSync(resolve(repoDir, "FORK-HOOKS.md"), "| File | Purpose | Lines |\n|---|---|---|\n| `README.md` | notice | +1/-0 |\n");
		writeFileSync(resolve(repoDir, "README.md"), "base\n");
		git("add", ".");
		git("commit", "-m", "chore: init");
		git("tag", "v0.1.0");
		git("checkout", "-b", "upstream-stable", "v0.1.0");
		writeFileSync(resolve(repoDir, "README.md"), "updated\n");
		git("add", "README.md");
		git("commit", "-m", "fix(auth): fail-closed token check (#101)");
		git("tag", "v0.1.1");
		git("checkout", "main");

		const prevPath = process.env.PATH;
		process.env.PATH = `${binDir}:${prevPath}`;
		try {
			const created = publishStableAlerts({ repoDir, mainRef: "main", limit: 1 });
			assert.deepEqual(created, ["v0.1.1"]);

			// Verify workflow-sync rejects unknown status 70 and conflict markers.
			assert.throws(() =>
				publishSyncResult({ cwd: repoDir, status: 70, branch: "sync/2026-12-17", reportPath: "r.md", date: "2026-12-17" }),
			);

			mkdirSync(resolve(repoDir, "fork/sync-reports"), { recursive: true });
			writeFileSync(resolve(repoDir, "fork/sync-reports/2026-12-17.md"), "# Report\n");
			writeFileSync(resolve(repoDir, "README.md"), "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> upstream\n");
			git("add", "README.md");
			assert.throws(() => assertNoConflicts(repoDir), /conflict markers/);
			git("reset", "HEAD", "--", "README.md");
			git("checkout", "--", "README.md");

			// Clean PR publish closes superseded open PR #77 and creates the new one.
			const res = publishSyncResult({
				cwd: repoDir,
				status: 0,
				branch: "sync/2026-12-17",
				reportPath: "fork/sync-reports/2026-12-17.md",
				date: "2026-12-17",
			});
			assert.equal(res.action, "created-pr");
			assert.deepEqual(res.closed, [77]);

			// Truncation respects GitHub's 65,536 char limit.
			const longBody = truncateBody("x".repeat(70_000), "fork/sync-reports/2026-12-17.md");
			assert.ok(longBody.length < 65_536);
			assert.ok(longBody.includes("fork/sync-reports/2026-12-17.md"));
		} finally {
			process.env.PATH = prevPath;
		}

		const logged = readFileSync(callsLog, "utf8");
		assert.ok(logged.includes("upstream-stable-alert"));
		assert.ok(logged.includes("Superseded by"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("docs document Builder HQ, Apache-2.0 credit, FORK_SYNC_TOKEN setup, and correct AGENTS.md pointer placement", () => {
	const forkDoc = readFileSync(resolve(root, "FORK.md"), "utf8");
	assert.ok(forkDoc.includes("## Staying in sync"));
	assert.ok(forkDoc.includes("FORK_SYNC_TOKEN"));
	assert.ok(forkDoc.includes("gh workflow disable deploy-docs.yml"));
	assert.ok(forkDoc.includes("Protect `main`"));
	assert.ok(forkDoc.includes("VITE_AO_SHELL=0"));

	for (const file of ["README.md", "FORK.md"]) {
		const top = readFileSync(resolve(root, file), "utf8").split(/\r?\n/).slice(0, 10).join("\n");
		assert.ok(top.includes("Builder HQ"), file);
		assert.ok(top.includes("OrchestratorInc/agent-orchestrator"), file);
		assert.match(top, /Apache/i, file);
	}

	const agents = readFileSync(resolve(root, "AGENTS.md"), "utf8");
	const designStart = agents.indexOf("UI follows `DESIGN.md`");
	const cornerIdx = agents.indexOf("**Corner radius:**", designStart);
	const pointerIdx = agents.indexOf("DESIGN-BUILDER-HQ.md", designStart);
	assert.ok(pointerIdx > cornerIdx, "DESIGN-BUILDER-HQ.md pointer must not displace the first four CI-enforced bullets");

	const claude = readFileSync(resolve(root, "CLAUDE.md"), "utf8");
	assert.ok(claude.includes("DESIGN-BUILDER-HQ.md"));
});

test("gen-route-tree.mjs options match TanStackRouterVite options in vite.renderer.config.ts", () => {
	const gen = readFileSync(resolve(root, "scripts/fork/gen-route-tree.mjs"), "utf8");
	const viteCfg = readFileSync(resolve(root, "frontend/vite.renderer.config.ts"), "utf8");
	for (const snippet of [
		'routesDirectory: "./src/renderer/routes"',
		'generatedRouteTree: "./src/renderer/routeTree.gen.ts"',
		'target: "react"',
		"autoCodeSplitting: true",
	]) {
		assert.ok(gen.includes(snippet), `gen-route-tree.mjs missing ${snippet}`);
		assert.ok(viteCfg.includes(snippet), `vite.renderer.config.ts missing ${snippet}`);
	}
});
