#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRegistry } from "./hook-surface.mjs";

const toolRoot = fileURLToPath(new URL("../../", import.meta.url));

export function classifyCommitType(subject) {
	const m = subject.match(/^([a-zA-Z]+)(?:\([^)]*\))?!?:/);
	if (!m) return "other";
	const t = m[1].toLowerCase();
	if (["feat", "fix", "refactor", "chore", "docs", "test", "perf", "ci", "build", "style", "revert"].includes(t)) {
		return t;
	}
	return "other";
}

export function extractPrNumbers(subject) {
	const matches = [...subject.matchAll(/\(#(\d+)\)/g)];
	return matches.map((m) => m[1]);
}

export function buildSyncReport(data) {
	const {
		date,
		baseSha,
		upstreamSha,
		commits,
		hookedCommits,
		stableMatches,
		resolutions,
		unresolved,
		checks,
		brandMisses,
		localeIssues,
		hookSurfaceSummary,
	} = data;

	const byType = new Map();
	for (const c of commits) {
		const type = classifyCommitType(c.subject);
		const list = byType.get(type) ?? [];
		list.push(c);
		byType.set(type, list);
	}

	const lines = [];
	lines.push(`# Upstream sync report (${date})`);
	lines.push("");
	lines.push(`- Base: \`${baseSha.slice(0, 9)}\``);
	lines.push(`- Upstream: \`${upstreamSha.slice(0, 9)}\``);
	lines.push(`- Upstream commits taken: ${commits.length}`);
	lines.push(`- Unresolved conflicts: ${unresolved.length}`);
	lines.push("");

	lines.push("## Upstream commits by type");
	lines.push("");
	if (commits.length === 0) {
		lines.push("Already up to date.");
	} else {
		for (const [type, list] of [...byType.entries()].sort((a, b) => b[1].length - a[1].length)) {
			lines.push(`### ${type} (${list.length})`);
			for (const c of list) {
				lines.push(`- \`${c.sha.slice(0, 9)}\` ${c.subject}`);
			}
			lines.push("");
		}
	}

	lines.push("## Upstream commits touching hooked files");
	lines.push("");
	if (hookedCommits.length === 0) {
		lines.push("None.");
	} else {
		for (const item of hookedCommits) {
			lines.push(`- \`${item.sha.slice(0, 9)}\` ${item.subject} (${item.files.join(", ")})`);
		}
	}
	lines.push("");

	lines.push("## Stable-release fixes now in");
	lines.push("");
	if (stableMatches.length === 0) {
		lines.push("None matched from local stable tags.");
	} else {
		for (const item of stableMatches) {
			lines.push(`- \`${item.tag}\` #${item.pr}: ${item.subject}`);
		}
	}
	lines.push("");

	lines.push("## Conflicts and resolutions");
	lines.push("");
	if (resolutions.length === 0 && unresolved.length === 0) {
		lines.push("No conflicts.");
	} else {
		for (const r of resolutions) {
			lines.push(`- \`${r.file}\`: ${r.how}`);
		}
		for (const file of unresolved) {
			lines.push(`- \`${file}\`: **unresolved**`);
		}
	}
	lines.push("");

	lines.push("## Checks");
	lines.push("");
	if (checks.length === 0) {
		lines.push("Skipped.");
	} else {
		for (const check of checks) {
			lines.push(`- **${check.name}**: ${check.status}${check.detail ? ` — ${check.detail}` : ""}`);
		}
	}
	if (hookSurfaceSummary) {
		lines.push(`- **hook-surface**: ${hookSurfaceSummary}`);
	}
	lines.push("");

	lines.push("## Brand-text and locale overlay");
	lines.push("");
	if (brandMisses.length === 0) {
		lines.push("- Brand text table: 0 misses.");
	} else {
		lines.push(`- Brand text misses (${brandMisses.length}):`);
		for (const m of brandMisses) lines.push(`  - ${m}`);
	}
	if (localeIssues.length === 0) {
		lines.push("- Locale overlay: ok.");
	} else {
		lines.push(`- Locale overlay issues (${localeIssues.length}):`);
		for (const issue of localeIssues) lines.push(`  - ${issue}`);
	}
	lines.push("");
	return lines.join("\n");
}

function collectFromRepo(options) {
	const { repoDir, baseSha, upstreamSha, date, resolutionsFile, checksFile, hooksDoc } = options;
	const git = (...args) =>
		execFileSync("git", args, { cwd: repoDir, encoding: "utf8", maxBuffer: 1024 * 1024 * 20 }).trim();

	const logOut = git("log", "--no-merges", "--format=%H%x09%s", `${baseSha}..${upstreamSha}`);
	const commits = logOut
		? logOut.split("\n").map((line) => {
				const [sha, ...rest] = line.split("\t");
				return { sha, subject: rest.join("\t") };
			})
		: [];

	let hooksSet = new Set();
	const hooksPath = existsSync(resolve(repoDir, "FORK-HOOKS.md"))
		? resolve(repoDir, "FORK-HOOKS.md")
		: resolve(hooksDoc ?? resolve(toolRoot, "FORK-HOOKS.md"));
	if (existsSync(hooksPath)) {
		hooksSet = parseRegistry(readFileSync(hooksPath, "utf8"));
	}

	const hookedCommits = [];
	if (commits.length > 0 && hooksSet.size > 0) {
		const raw = git("log", "--no-merges", "--name-only", "--format=COMMIT:%H%x09%s", `${baseSha}..${upstreamSha}`);
		let current = null;
		for (const line of raw.split("\n")) {
			if (line.startsWith("COMMIT:")) {
				if (current && current.files.length > 0) hookedCommits.push(current);
				const [sha, ...rest] = line.slice("COMMIT:".length).split("\t");
				current = { sha, subject: rest.join("\t"), files: [] };
			} else if (line.trim() && current && hooksSet.has(line.trim())) {
				current.files.push(line.trim());
			}
		}
		if (current && current.files.length > 0) hookedCommits.push(current);
	}

	const takenPrs = new Map();
	for (const c of commits) {
		for (const pr of extractPrNumbers(c.subject)) {
			if (!takenPrs.has(pr)) takenPrs.set(pr, c.subject);
		}
	}

	const stableMatches = [];
	const stableTags = git("tag", "-l", "v*", "--sort=-creatordate")
		.split("\n")
		.filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
		.slice(0, 5);
	const seenStable = new Set();
	for (const tag of stableTags) {
		let tagLog = "";
		try {
			tagLog = git("log", "-n", "50", "--format=%s", tag);
		} catch {
			continue;
		}
		for (const subject of tagLog.split("\n")) {
			for (const pr of extractPrNumbers(subject)) {
				if (takenPrs.has(pr) && !seenStable.has(pr)) {
					seenStable.add(pr);
					stableMatches.push({ tag, pr, subject });
				}
			}
		}
	}

	const resolutions = [];
	if (resolutionsFile && existsSync(resolutionsFile)) {
		for (const line of readFileSync(resolutionsFile, "utf8").split(/\r?\n/)) {
			if (!line.trim()) continue;
			const [file, ...how] = line.split("\t");
			resolutions.push({ file, how: how.join("\t") });
		}
	}

	const unresolvedOut = git("diff", "--name-only", "--diff-filter=U");
	const unresolved = unresolvedOut ? unresolvedOut.split("\n").filter(Boolean) : [];

	const checks = [];
	if (checksFile && existsSync(checksFile)) {
		for (const line of readFileSync(checksFile, "utf8").split(/\r?\n/)) {
			if (!line.trim()) continue;
			const [name, status, ...detail] = line.split("\t");
			checks.push({ name, status, detail: detail.join("\t") });
		}
	}

	const brandMisses = [];
	const brandTablePath = resolve(repoDir, "frontend/src/renderer/fork/brand-text.json");
	if (existsSync(brandTablePath)) {
		const entries = JSON.parse(readFileSync(brandTablePath, "utf8"));
		const byFile = new Map();
		for (const entry of entries) {
			const list = byFile.get(entry.file) ?? [];
			list.push(entry);
			byFile.set(entry.file, list);
		}
		for (const [file, group] of byFile) {
			const fullPath = resolve(repoDir, "frontend", file);
			if (!existsSync(fullPath)) {
				brandMisses.push(`${file}: file missing`);
				continue;
			}
			let content = readFileSync(fullPath, "utf8");
			for (const { from, to, count } of group) {
				const parts = content.split(from);
				if (parts.length - 1 !== count) {
					brandMisses.push(`${file}: ${JSON.stringify(from)} expected ${count}, found ${parts.length - 1}`);
				} else {
					content = parts.join(to);
				}
			}
		}
	}

	const localeIssues = [];
	const splitScript = resolve(toolRoot, "scripts/fork/split-locales.mjs");
	if (existsSync(resolve(repoDir, "frontend/src/renderer/i18n/fork/en.json")) && existsSync(splitScript)) {
		try {
			execFileSync(process.execPath, [splitScript, "--check"], { cwd: repoDir, encoding: "utf8", stdio: "pipe" });
		} catch (error) {
			const msg = (error.stderr || error.stdout || error.message || "").toString().trim().split("\n")[0];
			localeIssues.push(msg || "split-locales --check failed");
		}
	}

	let hookSurfaceSummary = "";
	const hookScript = resolve(toolRoot, "scripts/fork/hook-surface.mjs");
	if (existsSync(resolve(repoDir, "FORK-HOOKS.md")) && existsSync(hookScript)) {
		try {
			const out = execFileSync(process.execPath, [hookScript, "--base", upstreamSha], {
				cwd: repoDir,
				encoding: "utf8",
				stdio: "pipe",
			});
			hookSurfaceSummary = out.trim().split("\n").pop() ?? "";
		} catch (error) {
			const lines = `${error.stdout ?? ""}\n${error.stderr ?? ""}`.trim().split("\n").filter(Boolean);
			const summaryLine = lines.find((l) => l.startsWith("hook-surface:"));
			const errLine = lines.find((l) => l.includes("unregistered upstream file"));
			hookSurfaceSummary = [summaryLine, errLine].filter(Boolean).join(" | ") || lines.slice(-2).join(" | ");
		}
	}

	return {
		date,
		baseSha,
		upstreamSha,
		commits,
		hookedCommits,
		stableMatches,
		resolutions,
		unresolved,
		checks,
		brandMisses,
		localeIssues,
		hookSurfaceSummary,
	};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = new Map();
	for (let i = 2; i < process.argv.length; i += 2) {
		args.set(process.argv[i], process.argv[i + 1]);
	}
	const repoDir = resolve(args.get("--repo") ?? process.cwd());
	const baseSha = args.get("--base");
	const upstreamSha = args.get("--upstream");
	const date = args.get("--date") ?? new Date().toISOString().slice(0, 10);
	const outPath = resolve(args.get("--out") ?? resolve(repoDir, `fork/sync-reports/${date}.md`));
	const data = collectFromRepo({
		repoDir,
		baseSha,
		upstreamSha,
		date,
		resolutionsFile: args.get("--resolutions"),
		checksFile: args.get("--checks"),
		hooksDoc: args.get("--hooks"),
	});
	const report = buildSyncReport(data);
	mkdirSync(dirname(outPath), { recursive: true });
	writeFileSync(outPath, report);
	console.log(
		`sync-report: ${data.commits.length} upstream commit(s), ${data.resolutions.length} auto-resolved, ${data.unresolved.length} unresolved -> ${outPath}`,
	);
}
