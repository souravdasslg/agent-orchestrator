import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function resolveRepoRoot(explicitRoot) {
	if (explicitRoot) return resolve(explicitRoot);
	return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
}

export function gitIn(root, args, { allowFail = false } = {}) {
	try {
		return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024 * 32 }).trim();
	} catch (error) {
		if (allowFail) return null;
		throw error;
	}
}

export function hasRef(root, ref) {
	return gitIn(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true }) !== null;
}

export function resolveUpstreamBase(root, explicitBase) {
	if (explicitBase) return explicitBase;
	// Mid-merge (before the merge commit is created): MERGE_HEAD is the upstream
	// tip being merged in, so compare against it rather than the pre-merge base.
	const mergeHead = gitIn(root, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD^{commit}"], { allowFail: true });
	if (mergeHead) return mergeHead;
	return gitIn(root, ["merge-base", "HEAD", "upstream/main"]);
}

export function filesMatchingUpstream(root, files, upstreamRef = "upstream/main") {
	const present = files.filter((file) => existsSync(resolve(root, file)));
	if (present.length === 0 || !hasRef(root, upstreamRef)) return new Set();
	const numstat = gitIn(root, ["-c", "core.quotePath=false", "diff", "--no-renames", "--numstat", upstreamRef]);
	const modeOnly = "0\t0\t";
	const changed = numstat.split(/\r?\n/).filter((line) => line && !line.startsWith(modeOnly));
	const changedFiles = new Set(changed.map((line) => line.split("\t").slice(2).join("\t")));
	return new Set(present.filter((file) => !changedFiles.has(file)));
}
