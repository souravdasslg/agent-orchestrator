// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error js-yaml has no bundled types
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without declaration file
import { analyzeStableTag, formatStableIssue, listStableTags } from "../../../../scripts/fork/stable-alert.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

describe("fork GitHub workflows", () => {
	it("parses fork-sync.yml and guarantees it never auto-merges", () => {
		const raw = readFileSync(resolve(root, ".github/workflows/fork-sync.yml"), "utf8");
		const doc = yaml.load(raw) as Record<string, any>;
		expect(doc.on.schedule).toBeDefined();
		expect(doc.on.workflow_dispatch).toBeDefined();
		expect(doc.jobs.sync.if).toContain("OrchestratorInc/agent-orchestrator");
		expect(raw).toContain("FORK_SYNC_TOKEN");
		expect(raw).toContain("upstream-sync");
		expect(raw).not.toMatch(/gh\s+pr\s+merge/);
	});

	it("parses fork-stable-alert.yml with daily schedule and dispatch", () => {
		const raw = readFileSync(resolve(root, ".github/workflows/fork-stable-alert.yml"), "utf8");
		const doc = yaml.load(raw) as Record<string, any>;
		expect(doc.on.schedule).toBeDefined();
		expect(doc.on.workflow_dispatch).toBeDefined();
		expect(doc.jobs["stable-alert"].if).toContain("OrchestratorInc/agent-orchestrator");
	});

	it("guards upstream pr-review-leaderboard to the upstream repository", () => {
		const raw = readFileSync(resolve(root, ".github/workflows/pr-review-leaderboard.yml"), "utf8");
		const doc = yaml.load(raw) as Record<string, any>;
		expect(doc.jobs.leaderboard.if).toBe("github.repository == 'OrchestratorInc/agent-orchestrator'");
	});

	it("analyzes local stable tags, missing fixes, hooked files, and risk words", () => {
		const dir = mkdtempSync(resolve(tmpdir(), "bhq-stable-alert-"));
		const git = (...args: string[]) =>
			execFileSync("git", args, {
				cwd: dir,
				encoding: "utf8",
				env: {
					...process.env,
					GIT_CONFIG_COUNT: "1",
					GIT_CONFIG_KEY_0: "commit.gpgsign",
					GIT_CONFIG_VALUE_0: "false",
				},
			}).trim();
		try {
			git("init", "-b", "main");
			git("config", "user.name", "Test");
			git("config", "user.email", "test@example.invalid");
			writeFileSync(resolve(dir, "FORK-HOOKS.md"), "| File | Purpose | Lines |\n|---|---|\n| `README.md` | notice | +1/-0 |\n");
			writeFileSync(resolve(dir, "README.md"), "base\n");
			git("add", ".");
			git("commit", "-m", "chore: initial");
			git("tag", "v0.1.0");

			// One fix already in main (by PR number)
			writeFileSync(resolve(dir, "in-main.txt"), "1\n");
			git("add", "in-main.txt");
			git("commit", "-m", "fix: already ported (#100)");

			// Create upstream branch from v0.1.0 with three commits: one already in main, two missing (one risky + hooked)
			git("checkout", "-b", "upstream-stable", "v0.1.0");
			writeFileSync(resolve(dir, "a.txt"), "a\n");
			git("add", "a.txt");
			git("commit", "-m", "fix: already ported (#100)");

			writeFileSync(resolve(dir, "README.md"), "changed\n");
			git("add", "README.md");
			git("commit", "-m", "fix(auth): fail closed on invalid token (#101)");

			writeFileSync(resolve(dir, "b.txt"), "b\n");
			git("add", "b.txt");
			git("commit", "-m", "fix: minor layout adjustment (#102)");
			git("tag", "v0.1.1");

			expect(listStableTags(dir)).toEqual(["v0.1.1", "v0.1.0"]);
			const analysis = analyzeStableTag({ repoDir: dir, tag: "v0.1.1", prevTag: "v0.1.0", mainRef: "main" });
			expect(analysis.title).toBe("Upstream v0.1.1: 3 fixes, 2 not yet in Builder HQ");
			expect(analysis.missingCount).toBe(2);
			const risky = analysis.entries.find((e: any) => e.prs.includes("101"));
			expect(risky.inMain).toBe(false);
			expect(risky.hookedFiles).toEqual(["README.md"]);
			expect(risky.riskWords).toEqual(expect.arrayContaining(["fail closed", "auth", "token"]));
			const body = formatStableIssue(analysis);
			expect(body).toContain("Upstream v0.1.1: 3 fixes, 2 not yet in Builder HQ");
			expect(body).toContain("hooks: README.md");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
