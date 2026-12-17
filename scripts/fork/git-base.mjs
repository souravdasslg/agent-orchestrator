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

export function matchesUpstreamBlob(root, relPath, upstreamRef = "upstream/main") {
	const fullPath = resolve(root, relPath);
	if (!existsSync(fullPath) || !hasRef(root, upstreamRef)) return false;
	const upstreamBlob = gitIn(root, ["rev-parse", "--verify", "--quiet", `${upstreamRef}:${relPath}`], { allowFail: true });
	if (!upstreamBlob) return false;
	const workingBlob = gitIn(root, ["hash-object", fullPath], { allowFail: true });
	return workingBlob !== null && workingBlob === upstreamBlob;
}
