// @vitest-environment node
import { expect, it } from "vitest";
// @ts-expect-error plain ESM script without declaration file
import { resolveLedgerConflicts } from "../../../../scripts/fork/resolve-ledger.mjs";
// @ts-expect-error plain ESM script without declaration file
import { buildSyncReport, classifyCommitType, extractPrNumbers } from "../../../../scripts/fork/sync-report.mjs";

it("unions both sides of a migration ledger conflict in numeric version order", () => {
	const input = [
		"var shippedMigrations = map[int64]string{",
		"\t10: \"0010_init.sql\",",
		"<<<<<<< HEAD",
		"\t20261208040937534: \"20261208040937534_crew.sql\", // Fork",
		"\t20261209100840264: \"20261209100840264_crew_jobs.sql\", // Fork",
		"=======",
		"\t20261208094931183: \"20261208094931183_session_owner.sql\",",
		">>>>>>> upstream/main",
		"}",
	].join("\n");

	const { resolved, count } = resolveLedgerConflicts(input);
	expect(count).toBe(1);
	expect(resolved).not.toContain("<<<<<<<");
	const i1 = resolved.indexOf("20261208040937534");
	const i2 = resolved.indexOf("20261208094931183");
	const i3 = resolved.indexOf("20261209100840264");
	expect(i1).toBeGreaterThan(-1);
	expect(i2).toBeGreaterThan(i1);
	expect(i3).toBeGreaterThan(i2);
});

it("classifies commit types, extracts PR numbers, and renders the sync report", () => {
	expect(classifyCommitType("fix(cli): guard null token (#4123)")).toBe("fix");
	expect(classifyCommitType("feat!: new API")).toBe("feat");
	expect(classifyCommitType("Merge branch main")).toBe("other");
	expect(extractPrNumbers("fix: backport (#101) and (#202)")).toEqual(["101", "202"]);

	const md = buildSyncReport({
		date: "2026-12-16",
		baseSha: "111111111111",
		upstreamSha: "222222222222",
		commits: [{ sha: "aaaa111111", subject: "fix: tighten check (#42)" }],
		hookedCommits: [{ sha: "aaaa111111", subject: "fix: tighten check (#42)", files: ["README.md"] }],
		stableMatches: [{ tag: "v0.16.0", pr: "42", subject: "fix: tighten check (#42)" }],
		resolutions: [{ file: "frontend/src/api/schema.ts", how: "auto-resolved" }],
		unresolved: ["README.md"],
		checks: [{ name: "fork:check", status: "PASS", detail: "ok" }],
		brandMisses: [],
		localeIssues: [],
		hookSurfaceSummary: "82 upstream files touched",
	});
	expect(md).toContain("### fix (1)");
	expect(md).toContain("`v0.16.0` #42");
	expect(md).toContain("`README.md`: **unresolved**");
	expect(md).toContain("Brand text table: 0 misses.");
});
