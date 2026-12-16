#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRegistry } from "./hook-surface.mjs";

export const RISK_WORDS = [
	"fail closed",
	"crash",
	"leak",
	"injection",
	"auth",
	"token",
	"permission",
	"sandbox",
	"webhook",
	"data loss",
	"revert",
];

const STABLE_TAG_RE = /^v\d+\.\d+\.\d+$/;
const PR_RE = /\(#(\d+)\)/g;

export function matchRiskWords(subject) {
	const lower = subject.toLowerCase();
	return RISK_WORDS.filter((word) => {
		const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`\\b${escaped}\\b`, "i").test(lower);
	});
}

function extractPrs(subject) {
	return [...subject.matchAll(PR_RE)].map((m) => m[1]);
}

export function analyzeStableTag({ repoDir, tag, prevTag, mainRef = "main", hooksFile }) {
	const git = (...args) =>
		execFileSync("git", args, { cwd: repoDir, encoding: "utf8", maxBuffer: 1024 * 1024 * 20 }).trim();

	const hooksPath = hooksFile ?? resolve(repoDir, "FORK-HOOKS.md");
	const hooks = existsSync(hooksPath) ? parseRegistry(readFileSync(hooksPath, "utf8")) : new Set();

	const mainLog = git("log", "--format=%s", mainRef);
	const mainPrs = new Set();
	for (const line of mainLog.split("\n")) {
		for (const pr of extractPrs(line)) mainPrs.add(pr);
	}

	const range = prevTag ? `${prevTag}..${tag}` : tag;
	const logArgs = prevTag
		? ["log", "--no-merges", "--name-only", "--format=COMMIT:%H%x09%s", range]
		: ["log", "--no-merges", "-n", "100", "--name-only", "--format=COMMIT:%H%x09%s", range];
	const raw = git(...logArgs);

	const commits = [];
	let current = null;
	for (const line of raw.split("\n")) {
		if (line.startsWith("COMMIT:")) {
			if (current) commits.push(current);
			const [sha, ...rest] = line.slice("COMMIT:".length).split("\t");
			const subject = rest.join("\t");
			current = { sha, subject, prs: extractPrs(subject), files: [] };
		} else if (line.trim() && current) {
			current.files.push(line.trim());
		}
	}
	if (current) commits.push(current);

	const entries = commits
		.filter((c) => c.prs.length > 0)
		.map((c) => {
			const inMain = c.prs.every((pr) => mainPrs.has(pr));
			const hookedFiles = c.files.filter((f) => hooks.has(f));
			const riskWords = matchRiskWords(c.subject);
			return {
				sha: c.sha,
				subject: c.subject,
				prs: c.prs,
				inMain,
				hookedFiles,
				riskWords,
			};
		});

	const missingCount = entries.filter((e) => !e.inMain).length;
	const title = `Upstream ${tag}: ${entries.length} fixes, ${missingCount} not yet in Builder HQ`;
	return { tag, prevTag: prevTag ?? null, title, total: entries.length, missingCount, entries };
}

export function formatStableIssue(analysis) {
	const lines = [];
	lines.push(`# ${analysis.title}`);
	lines.push("");
	lines.push(`- Tag: \`${analysis.tag}\`${analysis.prevTag ? ` (since \`${analysis.prevTag}\`)` : ""}`);
	lines.push(`- Matched PR commits: ${analysis.total}`);
	lines.push(`- Not yet in \`main\`: ${analysis.missingCount}`);
	lines.push("");
	lines.push("| Status | Commit | Flags | Subject |");
	lines.push("|---|---|---|---|");
	for (const e of analysis.entries) {
		const status = e.inMain ? "in main" : "**missing**";
		const flags = [];
		if (e.riskWords.length > 0) flags.push(`risk: ${e.riskWords.join(", ")}`);
		if (e.hookedFiles.length > 0) flags.push(`hooks: ${e.hookedFiles.join(", ")}`);
		lines.push(`| ${status} | \`${e.sha.slice(0, 9)}\` | ${flags.join("; ") || "—"} | ${e.subject.replaceAll("|", "\\|")} |`);
	}
	lines.push("");
	return lines.join("\n");
}

export function listStableTags(repoDir) {
	const out = execFileSync("git", ["tag", "-l", "v*", "--sort=-version:refname"], {
		cwd: repoDir,
		encoding: "utf8",
	}).trim();
	return out ? out.split("\n").filter((t) => STABLE_TAG_RE.test(t)) : [];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = new Map();
	let jsonMode = false;
	for (let i = 2; i < process.argv.length; i++) {
		if (process.argv[i] === "--json") {
			jsonMode = true;
		} else if (process.argv[i].startsWith("--")) {
			args.set(process.argv[i], process.argv[i + 1]);
			i++;
		}
	}
	const repoDir = resolve(args.get("--repo") ?? process.cwd());
	const mainRef = args.get("--main") ?? "main";
	const limit = Number.parseInt(args.get("--limit") ?? "3", 10);
	const allTags = listStableTags(repoDir);
	const explicitTag = args.get("--tag");
	const selected = explicitTag ? [explicitTag] : allTags.slice(0, limit);

	const results = selected.map((tag) => {
		const idx = allTags.indexOf(tag);
		const prevTag = args.get("--prev") ?? (idx >= 0 && idx + 1 < allTags.length ? allTags[idx + 1] : undefined);
		const analysis = analyzeStableTag({ repoDir, tag, prevTag, mainRef });
		return { ...analysis, body: formatStableIssue(analysis) };
	});

	if (jsonMode) {
		console.log(JSON.stringify(results, null, 2));
	} else {
		for (const item of results) {
			console.log(item.body);
		}
	}
}
