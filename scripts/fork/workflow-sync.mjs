#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BODY_CHARS = 60_000;

export function truncateBody(text, reportPath) {
	if (text.length <= MAX_BODY_CHARS) return text;
	const suffix = `\n\n---\n*(Report truncated to fit GitHub's body limit; see \`${reportPath}\` for the full report.)*\n`;
	return `${text.slice(0, MAX_BODY_CHARS - suffix.length)}${suffix}`;
}

export function assertNoConflicts(cwd) {
	const unmerged = execFileSync("git", ["diff", "--name-only", "--diff-filter=U"], { cwd, encoding: "utf8" }).trim();
	if (unmerged) throw new Error(`Refusing to publish: unmerged files remain:\n${unmerged}`);
	const tracked = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd, encoding: "utf8" })
		.trim()
		.split("\n")
		.filter(Boolean);
	for (const rel of tracked) {
		const full = resolve(cwd, rel);
		if (!existsSync(full)) continue;
		const content = readFileSync(full, "utf8");
		if (/^<<<<<<< /m.test(content)) {
			throw new Error(`Refusing to publish: conflict markers found in ${rel}`);
		}
	}
}

export function publishSyncResult({ cwd, status, branch, reportPath, date, repo, token, exec = execFileSync }) {
	if (![0, 2, 3].includes(status)) {
		throw new Error(`Unexpected sync-upstream exit status ${status}; refusing to publish`);
	}
	const reportFull = resolve(cwd, reportPath);
	if (!existsSync(reportFull)) {
		throw new Error(`Expected sync report at ${reportFull}`);
	}
	const bodyText = truncateBody(readFileSync(reportFull, "utf8"), reportPath);
	const bodyFile = resolve(cwd, ".sync-body.tmp.md");
	writeFileSync(bodyFile, bodyText);
	const env = { ...process.env, ...(token ? { GH_TOKEN: token } : {}) };

	if (status === 2) {
		const count = exec("git", ["diff", "--name-only", "--diff-filter=U"], { cwd, encoding: "utf8" })
			.trim()
			.split("\n")
			.filter(Boolean).length;
		const title = `Upstream sync conflict (${date}): ${count} file(s)`;
		try {
			exec("gh", ["label", "create", "upstream-sync", "--description", "Automated upstream sync", "--color", "D93F0B"], { cwd, env, stdio: "ignore" });
		} catch {
			// label already exists
		}
		const openIssues = JSON.parse(
			exec("gh", ["issue", "list", "--label", "upstream-sync", "--state", "open", "--json", "number,title"], {
				cwd,
				env,
				encoding: "utf8",
			}),
		);
		const existing = openIssues.find((issue) => issue.title.startsWith("Upstream sync conflict"));
		if (existing) {
			exec("gh", ["issue", "comment", String(existing.number), "--body-file", bodyFile], { cwd, env, stdio: "inherit" });
			exec("gh", ["issue", "edit", String(existing.number), "--title", title], { cwd, env, stdio: "inherit" });
		} else {
			exec("gh", ["issue", "create", "--title", title, "--body-file", bodyFile, "--label", "upstream-sync"], { cwd, env, stdio: "inherit" });
		}
		return { action: existing ? "commented-conflict-issue" : "created-conflict-issue" };
	}

	// Stage only the sync report plus already-tracked/merged changes (never untracked build artifacts).
	exec("git", ["add", "-u"], { cwd, stdio: "inherit" });
	exec("git", ["add", "--", reportPath], { cwd, stdio: "inherit" });
	assertNoConflicts(cwd);
	const hasStaged = exec("git", ["diff", "--cached", "--name-only"], { cwd, encoding: "utf8" }).trim();
	if (hasStaged) {
		exec("git", ["commit", "-m", `chore(sync): merge upstream main (${date})`], { cwd, stdio: "inherit" });
	}

	const pushUrl = token && repo ? `https://x-access-token:${token}@github.com/${repo}.git` : "origin";
	exec("git", ["push", pushUrl, `HEAD:refs/heads/${branch}`, "--force-with-lease"], { cwd, env, stdio: "inherit" });

	try {
		exec("gh", ["label", "create", "upstream-sync", "--description", "Automated upstream sync", "--color", "0E8A16"], { cwd, env, stdio: "ignore" });
	} catch {
		// label already exists
	}
	const openPrs = JSON.parse(
		exec("gh", ["pr", "list", "--label", "upstream-sync", "--base", "main", "--state", "open", "--json", "number,headRefName"], {
			cwd,
			env,
			encoding: "utf8",
		}),
	);
	const title = status === 3 ? `chore(sync): upstream main (${date}) [checks failed]` : `chore(sync): upstream main (${date})`;
	const sameHead = openPrs.find((pr) => pr.headRefName === branch);
	if (sameHead) {
		exec("gh", ["pr", "edit", String(sameHead.number), "--title", title, "--body-file", bodyFile, "--add-label", "upstream-sync"], { cwd, env, stdio: "inherit" });
		return { action: "updated-pr", number: sameHead.number };
	}
	for (const oldPr of openPrs) {
		exec("gh", ["pr", "close", String(oldPr.number), "--comment", `Superseded by \`${branch}\`.`], { cwd, env, stdio: "inherit" });
	}
	exec("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", title, "--body-file", bodyFile, "--label", "upstream-sync"], { cwd, env, stdio: "inherit" });
	return { action: "created-pr", closed: openPrs.map((p) => p.number) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const argVal = (flag) => {
		const idx = process.argv.indexOf(flag);
		return idx !== -1 ? process.argv[idx + 1] : undefined;
	};
	publishSyncResult({
		cwd: resolve(argVal("--cwd") ?? process.cwd()),
		status: Number.parseInt(argVal("--status") ?? "-1", 10),
		branch: argVal("--branch"),
		reportPath: argVal("--report"),
		date: argVal("--date"),
		repo: argVal("--repo") ?? process.env.GITHUB_REPOSITORY,
		token: process.env.GH_TOKEN,
	});
}
