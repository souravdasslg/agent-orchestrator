#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeStableTag, formatStableIssue, listStableTags } from "./stable-alert.mjs";

const ALERT_LABEL = "upstream-stable-alert";

export function publishStableAlerts({ repoDir, mainRef = "main", limit = 3, exec = execFileSync }) {
	const allTags = listStableTags(repoDir);
	const selected = allTags.slice(0, limit);
	try {
		exec("gh", ["label", "create", ALERT_LABEL, "--description", "Upstream stable release alert", "--color", "1D76DB"], {
			cwd: repoDir,
			stdio: "ignore",
		});
	} catch {
		// label already exists
	}
	const existing = JSON.parse(
		exec("gh", ["issue", "list", "--label", ALERT_LABEL, "--state", "all", "--limit", "200", "--json", "title"], {
			cwd: repoDir,
			encoding: "utf8",
		}),
	).map((item) => item.title);

	const created = [];
	for (const tag of selected) {
		if (existing.some((title) => title.startsWith(`Upstream ${tag}:`))) continue;
		const idx = allTags.indexOf(tag);
		const prevTag = idx >= 0 && idx + 1 < allTags.length ? allTags[idx + 1] : undefined;
		const analysis = analyzeStableTag({ repoDir, tag, prevTag, mainRef });
		const body = formatStableIssue(analysis);
		const bodyPath = resolve(repoDir, `.stable-alert-${tag}.tmp.md`);
		writeFileSync(bodyPath, body);
		exec("gh", ["issue", "create", "--title", analysis.title, "--body-file", bodyPath, "--label", ALERT_LABEL], {
			cwd: repoDir,
			stdio: "inherit",
		});
		created.push(tag);
	}
	return created;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const argVal = (flag) => {
		const idx = process.argv.indexOf(flag);
		return idx !== -1 ? process.argv[idx + 1] : undefined;
	};
	const created = publishStableAlerts({
		repoDir: resolve(argVal("--repo") ?? process.cwd()),
		mainRef: argVal("--main") ?? "main",
		limit: Number.parseInt(argVal("--limit") ?? "3", 10),
	});
	console.log(`workflow-stable-alert: created ${created.length} issue(s)`);
}
