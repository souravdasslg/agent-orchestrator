// `bun run dev:warm`: make a fresh checkout ready for `bun run dev` in seconds.
//
// 1. frontend/node_modules: if a previous checkout ran a real `bun install`
//    with a byte-identical bun.lock (same Bun, platform), clone that install
//    (APFS clonefile on macOS, reflink on Linux, plain copy elsewhere).
//    Otherwise run `bun install --frozen-lockfile` here and store a clone of
//    the result in ~/.ao/warm (AO_WARM_DIR overrides) for the next checkout.
//    A stored install is never modified afterwards, and is never written from
//    a launched app: it is captured straight after install, before Vite or
//    Electron touch it.
// 2. Runs scripts/dev-prepare.mjs (the predev steps, content-keyed and cached).
//
// Only git-ignored paths are written; dev:warm aborts if a target is tracked
// and verifies `git status` is unchanged at the end. Any clone failure falls
// back to the normal slow path (`bun install --frozen-lockfile`, real builds).
//
// Usage: bun scripts/dev-warm.mjs [--worktree <path>] [--dry-run]
//          [--skip-prepare] [--replace] [--reuse-daemon <path to ao>]
// --worktree defaults to the checkout containing the current directory.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	absoluteSymlinks,
	assertIgnoredOutputs,
	cacheKey,
	cloneStrategies,
	cloneTree,
	fileIsIdentical,
	isDirectory,
	log,
	lookupEntry,
	nodeModulesDrift,
	summarizeDrift,
	planDeps,
	pruneEntries,
	readJSON,
	runGit,
	storeEntry,
	warmStoreRoot,
	writeJSON,
} from "./dev-cache.mjs";

const STORE_NAME = "node_modules";
const INSTALL_STAMP = ".ao-warm.json";
// Per-checkout caches inside node_modules that must never travel between
// checkouts (Vite's optimizer cache resolves React by absolute path).
const NEVER_SHARED = [".vite", ".cache", ".vite-temp"];
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides", "bundleDependencies"];

export function parseArgs(argv) {
	const options = { worktree: null, dryRun: false, skipPrepare: false, replace: false, reuseDaemon: null };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--dry-run") options.dryRun = true;
		else if (arg === "--skip-prepare") options.skipPrepare = true;
		else if (arg === "--replace") options.replace = true;
		else if (arg === "--worktree" || arg === "--reuse-daemon") {
			const value = argv[i + 1];
			if (!value || value.startsWith("--")) throw new Error(`${arg} needs a path`);
			options[arg === "--worktree" ? "worktree" : "reuseDaemon"] = value;
			i += 1;
		} else throw new Error(`unknown argument ${arg}`);
	}
	return options;
}

// The part of package.json that decides what `bun install` installs.
export function dependencyFields(packageJSON) {
	const picked = {};
	for (const field of DEPENDENCY_FIELDS) if (packageJSON[field] !== undefined) picked[field] = packageJSON[field];
	return picked;
}

function sha(buffer) {
	return createHash("sha256").update(buffer).digest("hex");
}

function bunCommand() {
	return process.platform === "win32" ? "bun.exe" : "bun";
}

function capture(command, args, options = {}) {
	const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, shell: process.platform === "win32", ...options });
	return result.error || result.status !== 0 ? null : result.stdout.trim();
}

export function depsKeyParts({ lockfile, packageJSON, linkedPackageJSONs, node, bun, npm, platform, arch, selection = {} }) {
	return {
		selection,
		store: STORE_NAME,
		lockfile: sha(lockfile),
		packageJSON: dependencyFields(packageJSON),
		linked: Object.fromEntries(Object.entries(linkedPackageJSONs).map(([rel, json]) => [rel, dependencyFields(json)])),
		node,
		bun: bun ?? npm,
		platform,
		arch,
	};
}

export function npmSelection(env = process.env) {
	const picked = {};
	for (const name of ["npm_config_omit", "npm_config_include", "npm_config_production", "npm_config_only", "NODE_ENV"]) {
		const value = env[name] ?? env[name.toUpperCase()];
		if (value) picked[name] = value;
	}
	return picked;
}

function linkedPackages(frontend, packageJSON) {
	const linked = {};
	for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
		for (const spec of Object.values(packageJSON[field] ?? {})) {
			if (typeof spec !== "string" || !spec.startsWith("file:")) continue;
			const rel = spec.slice("file:".length);
			linked[rel] = readJSON(path.join(frontend, rel, "package.json"), {});
		}
	}
	return linked;
}

function seconds(t0) {
	return `${((Date.now() - t0) / 1000).toFixed(1)}s`;
}

function gitStatus(root) {
	return runGit(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
}

function resolveWorktree(requested) {
	const start = path.resolve(requested ?? process.cwd());
	const top = runGit(start, ["rev-parse", "--show-toplevel"])?.trim();
	if (!top) throw new Error(`${start} is not inside a git checkout`);
	const root = realpathSync(top);
	const frontend = path.join(root, "frontend");
	for (const file of ["package.json", "bun.lock"]) {
		if (!existsSync(path.join(frontend, file))) throw new Error(`${frontend} has no ${file}`);
	}
	return { root, frontend };
}

function bunInstall(frontend) {
	log("running bun install --frozen-lockfile");
	const result = spawnSync(bunCommand(), ["install", "--frozen-lockfile"], { cwd: frontend, stdio: "inherit", windowsHide: true, shell: process.platform === "win32" });
	if (result.error || result.status !== 0) throw new Error(`bun install failed (${result.error?.message ?? `exit ${result.status}`})`);
}

function seedStore(store, key, frontend, nodeModules) {
	const links = absoluteSymlinks(nodeModules);
	if (links.length > 0) {
		log(`not caching this install: it has absolute symlinks (${links.slice(0, 3).join(", ")})`);
		return;
	}
	const t0 = Date.now();
	storeEntry(store, STORE_NAME, key, nodeModules, { lockfileSHA256: sha(readFileSync(path.join(frontend, "bun.lock"))) }, {
		omit: [...NEVER_SHARED, INSTALL_STAMP],
		files: { "bun.lock": path.join(frontend, "bun.lock") },
	});
	const pruned = pruneEntries(store, STORE_NAME);
	log(`cached this install for other checkouts in ${seconds(t0)}${pruned.length ? ` (pruned ${pruned.length} older)` : ""}`);
}

async function warmDeps({ root, frontend }, options) {
	const nodeModules = path.join(frontend, "node_modules");
	const packageJSON = JSON.parse(readFileSync(path.join(frontend, "package.json"), "utf8"));
	const lockfilePath = path.join(frontend, "bun.lock");
	const lockfile = readFileSync(lockfilePath);
	const lockfileSHA256 = sha(lockfile);
	const bun = capture(bunCommand(), ["--version"]) ?? "unknown";
	const key = cacheKey(
		depsKeyParts({
			lockfile,
			packageJSON,
			linkedPackageJSONs: linkedPackages(frontend, packageJSON),
			node: process.version,
			bun,
			platform: process.platform,
			arch: process.arch,
			selection: npmSelection(),
		}),
	);
	const store = warmStoreRoot();
	const hasNodeModules = isDirectory(nodeModules);
	const installedKey = hasNodeModules ? (readJSON(path.join(nodeModules, INSTALL_STAMP), null)?.key ?? null) : null;
	// Even a stamped install can drift (a package deleted or reinstalled by hand).
	const drift = hasNodeModules ? nodeModulesDrift(frontend) : [];
	const entry = lookupEntry(store, STORE_NAME, key);
	const cachedLock = entry ? path.join(path.dirname(entry), "bun.lock") : null;
	const plan = planDeps({
		hasNodeModules: hasNodeModules && !(options.replace && !installedKey),
		installedKey,
		key,
		storeHit: Boolean(entry),
		lockfilesIdentical: Boolean(cachedLock) && fileIsIdentical(cachedLock, lockfilePath),
		cloneSupported: process.platform !== "win32" && cloneStrategies(process.platform).length > 1,
		drift: drift.length > 0,
	});
	log(`node_modules: ${plan.action} - ${plan.reason} (key ${key.slice(0, 12)}, store ${store})`);
	if (options.dryRun || plan.action === "keep" || plan.action === "foreign") return;

	assertIgnoredOutputs(root, ["frontend/node_modules"]);
	if (hasNodeModules) {
		log(
			drift.length > 0
				? `removing the existing node_modules: it no longer matches bun.lock (${summarizeDrift(drift)})`
				: installedKey
					? "removing the previous dev:warm install (its inputs changed)"
					: "removing the existing node_modules (--replace)",
		);
		rmSync(nodeModules, { recursive: true, force: true });
	}
	const t0 = Date.now();
	if (plan.action === "clone") {
		try {
			const method = cloneTree(entry, nodeModules);
			writeJSON(path.join(nodeModules, INSTALL_STAMP), { key, lockfileSHA256, from: path.dirname(entry), method });
			log(`node_modules cloned in ${seconds(t0)} via ${method}`);
			return;
		} catch (error) {
			log(`clone failed (${error.message}); falling back to bun install`);
			rmSync(nodeModules, { recursive: true, force: true });
		}
	}
	bunInstall(frontend);
	log(`bun install took ${seconds(t0)}`);
	try {
		seedStore(store, key, frontend, nodeModules);
	} catch (error) {
		log(`could not cache this install (${error.message}); bun install itself succeeded`);
	}
	writeJSON(path.join(nodeModules, INSTALL_STAMP), { key, lockfileSHA256, from: "bun install" });
}

// The checkout's own dev-prepare when it has one; otherwise (a branch that
// predates it) the copy beside this script, pointed at the checkout.
function prepare({ root, frontend }, options) {
	const own = path.join(frontend, "scripts", "dev-prepare.mjs");
	const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), "dev-prepare.mjs");
	const args = existsSync(own) ? [own] : [bundled, "--worktree", root];
	if (!existsSync(own)) {
		log("this checkout predates dev-prepare.mjs; using dev:warm's copy. Launch with `bun run dev --ignore-scripts` so its old predev chain does not rebuild everything");
	}
	if (options.dryRun) args.push("--dry-run");
	const env = { ...process.env };
	if (options.reuseDaemon) env.AO_DEV_DAEMON_REUSE = path.resolve(options.reuseDaemon);
	const result = spawnSync(process.execPath, args, { cwd: frontend, env, stdio: "inherit", windowsHide: true });
	if (result.error || result.status !== 0) throw new Error(`predev steps failed (${result.error?.message ?? `exit ${result.status}`})`);
	return !existsSync(own);
}

export async function main(argv) {
	const options = parseArgs(argv);
	const started = Date.now();
	const checkout = resolveWorktree(options.worktree);
	log(`${options.dryRun ? "dry run for" : "warming"} ${checkout.root}`);
	const statusBefore = gitStatus(checkout.root);

	let legacy = false;
	await warmDeps(checkout, options);
	if (!options.skipPrepare) {
		if (!options.dryRun && !isDirectory(path.join(checkout.frontend, "node_modules"))) throw new Error("node_modules is missing; cannot run the predev steps");
		legacy = prepare(checkout, options);
	}

	const statusAfter = gitStatus(checkout.root);
	if (statusBefore !== statusAfter) {
		throw new Error(`git status changed while warming ${checkout.root}; dev:warm only writes ignored paths, so inspect \`git status\` now`);
	}
	const launch = legacy ? "`bun run dev --ignore-scripts`" : "`bun run dev`";
	log(`${options.dryRun ? "dry run finished" : `ready for ${launch} in frontend/`} in ${seconds(started)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		await main(process.argv.slice(2));
	} catch (error) {
		console.error(`[dev-warm] FAILED: ${error.message}`);
		console.error("[dev-warm] The slow path still works: cd frontend && bun install --frozen-lockfile && bun run dev");
		process.exitCode = 1;
	}
}
