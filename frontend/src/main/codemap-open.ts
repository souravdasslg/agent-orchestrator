// Fork addition (Map): line-aware open-in-editor helper reusing editor-handoff's
// editor discovery and user preference. Accepts calls from both the main window
// and the popped-out Map window, validating that targets stay inside checkoutPath.

import fs from "node:fs";
import path from "node:path";
import type { EditorId } from "../shared/editor-handoff";
import type { MapOpenFileRequest } from "../shared/map-window";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
import { EDITOR_CANDIDATES, resolveEditor, type EditorHandoffDeps } from "./editor-handoff";

const VSCODE_FAMILY = new Set<EditorId>([
	"vscode",
	"vscode-insiders",
	"cursor",
	"windsurf",
	"vscodium",
	"trae",
	"kiro",
	"positron",
	"antigravity",
]);

const JETBRAINS_FAMILY = new Set<EditorId>([
	"intellij",
	"webstorm",
	"pycharm",
	"goland",
	"phpstorm",
	"rubymine",
	"clion",
	"rider",
	"android-studio",
	"fleet",
]);

export interface CodemapOpenDeps {
	platform: NodeJS.Platform;
	env: NodeJS.ProcessEnv;
	homeDir: string;
	resolveCheckout: (projectId: string, checkout?: string) => Promise<string>;
	readPreference: () => Promise<EditorId>;
	launch: (command: string, args: readonly string[], cwd: string) => Promise<void>;
	realPath: (candidatePath: string) => Promise<string>;
	isExecutable?: (candidatePath: string) => boolean;
	isDirectory?: (candidatePath: string) => boolean;
	readFileHead?: (candidatePath: string) => string | undefined;
}

export interface CodemapCheckoutResolverDeps {
	daemonPort: () => number | undefined;
	timeoutMs: number;
	unavailable: (message: string) => Error;
	resolveSessionWorkspace: (sessionId: string) => Promise<string>;
}

/** Resolves a project, or a session checkout of it, to its path through the loopback daemon. */
export function createCodemapCheckoutResolver(deps: CodemapCheckoutResolverDeps): CodemapOpenDeps["resolveCheckout"] {
	async function getJson(route: string): Promise<{ ok: boolean; body: Record<string, unknown> }> {
		const port = deps.daemonPort();
		if (!port) throw deps.unavailable("Daemon is not ready.");
		const signal = AbortSignal.timeout(deps.timeoutMs);
		const response = await fetch(`http://127.0.0.1:${port}/api/v1/${route}`, { signal }).catch(() => {
			throw deps.unavailable(signal.aborted ? "Timed out while resolving the project checkout." : "Daemon is not reachable.");
		});
		return { ok: response.ok, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
	}

	return async (projectId, checkout) => {
		if (checkout && checkout !== "default") {
			const { ok, body } = await getJson(`sessions/${encodeURIComponent(checkout)}`);
			if (!ok || (body.session as { projectId?: unknown } | undefined)?.projectId !== projectId) {
				throw new AoError("CODEMAP_OPEN_OUTSIDE_CHECKOUT", "Checkout does not belong to the requested project");
			}
			return deps.resolveSessionWorkspace(checkout);
		}
		const { ok, body } = await getJson(`projects/${encodeURIComponent(projectId)}`);
		const projectPath = (body.project as { path?: unknown } | undefined)?.path;
		if (!ok || typeof projectPath !== "string" || !path.isAbsolute(projectPath)) {
			const message = !ok && typeof body.message === "string" ? body.message : "Project checkout is not available.";
			throw new AoError("CODEMAP_OPEN_INVALID_CHECKOUT", message);
		}
		return projectPath;
	};
}

/** Builds line-aware CLI arguments for editors that support opening at a specific line. */
export function buildLineAwareEditorArgs(
	editorId: EditorId,
	command: string,
	filePath: string,
	line: number | undefined,
	fallbackFileArgs?: (fp: string) => string[],
): string[] {
	const validLine = typeof line === "number" && Number.isInteger(line) && line > 0 ? line : undefined;
	if (!validLine) {
		return fallbackFileArgs ? fallbackFileArgs(filePath) : [filePath];
	}
	const isMacOpen = command === "/usr/bin/open";
	if (VSCODE_FAMILY.has(editorId)) {
		if (isMacOpen && fallbackFileArgs) {
			return fallbackFileArgs(filePath);
		}
		return ["-g", `${filePath}:${validLine}`];
	}
	if (JETBRAINS_FAMILY.has(editorId)) {
		if (isMacOpen && fallbackFileArgs) {
			return fallbackFileArgs(filePath);
		}
		return ["--line", String(validLine), filePath];
	}
	if (editorId === "zed") {
		if (isMacOpen && fallbackFileArgs) {
			return fallbackFileArgs(filePath);
		}
		return [`${filePath}:${validLine}`];
	}
	return fallbackFileArgs ? fallbackFileArgs(filePath) : [filePath];
}

function defaultIsExecutable(candidatePath: string): boolean {
	try {
		fs.accessSync(candidatePath, fs.constants.X_OK);
		return fs.statSync(candidatePath).isFile();
	} catch {
		return false;
	}
}

function defaultIsDirectory(candidatePath: string): boolean {
	try {
		return fs.statSync(candidatePath).isDirectory();
	} catch {
		return false;
	}
}

function defaultReadFileHead(candidatePath: string): string | undefined {
	try {
		const fd = fs.openSync(candidatePath, "r");
		try {
			const buf = Buffer.alloc(512);
			const n = fs.readSync(fd, buf, 0, buf.length, 0);
			return buf.subarray(0, n).toString("utf8");
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return undefined;
	}
}

function isInside(api: typeof path.posix | typeof path.win32, root: string, target: string, caseInsensitive: boolean): boolean {
	const normRoot = caseInsensitive ? api.normalize(root).toLowerCase() : api.normalize(root);
	const normTarget = caseInsensitive ? api.normalize(target).toLowerCase() : api.normalize(target);
	if (normTarget === normRoot) return true;
	const rel = api.relative(normRoot, normTarget);
	return rel !== "" && !rel.startsWith("..") && !api.isAbsolute(rel);
}

/** Opens a repo-relative file (optionally at a 1-based line) in the user's preferred editor. */
export async function openCodemapFileInEditor(
	deps: CodemapOpenDeps,
	input: MapOpenFileRequest,
): Promise<{ editorId: EditorId; command: string; args: string[] }> {
	const projectId = input.projectId.trim();
	const rawFile = input.filePath.trim();
	if (!projectId || !rawFile || /[\x00-\x1f]/.test(rawFile)) {
		throw new AoError("CODEMAP_OPEN_INVALID_PATH", "Invalid file path");
	}
	const api = deps.platform === "win32" ? path.win32 : path.posix;
	const checkout = (await deps.resolveCheckout(projectId, input.checkout?.trim() || undefined)).trim();
	if (!api.isAbsolute(checkout)) {
		throw new AoError("CODEMAP_OPEN_INVALID_CHECKOUT", "Project checkout could not be resolved");
	}
	const realRoot = await deps.realPath(checkout);
	const candidate = api.isAbsolute(rawFile) ? rawFile : api.join(realRoot, rawFile);
	const realTarget = await deps.realPath(candidate).catch(() => {
		throw new AoError("CODEMAP_OPEN_NOT_FOUND", `Path no longer exists: ${rawFile}`);
	});
	if (!isInside(api, realRoot, realTarget, deps.platform === "win32")) {
		throw new AoError("CODEMAP_OPEN_OUTSIDE_CHECKOUT", "Path is outside the project checkout");
	}

	const isExec = deps.isExecutable ?? defaultIsExecutable;
	const isDir = deps.isDirectory ?? defaultIsDirectory;
	const readHead = deps.readFileHead ?? defaultReadFileHead;
	const handoffDeps = {
		platform: deps.platform,
		env: deps.env,
		homeDir: deps.homeDir,
	} as EditorHandoffDeps;

	const preferred = await deps.readPreference().catch(() => "vscode" as EditorId);
	const ordered = [
		...EDITOR_CANDIDATES.filter((c) => c.id === preferred),
		...EDITOR_CANDIDATES.filter((c) => c.id !== preferred),
	];

	for (const candidateEditor of ordered) {
		const resolved = resolveEditor(candidateEditor, handoffDeps, isExec, isDir, readHead);
		if (!resolved) continue;
		const args = isDir(realTarget)
			? resolved.argsForWorkspace(realTarget)
			: buildLineAwareEditorArgs(candidateEditor.id, resolved.command, realTarget, input.line, resolved.argsForFile);
		const cwd = isDir(realTarget) ? realTarget : api.dirname(realTarget);
		await deps.launch(resolved.command, args, cwd);
		return { editorId: candidateEditor.id, command: resolved.command, args };
	}

	throw new AoError("CODEMAP_OPEN_NO_EDITOR", "No supported editor was found on this machine");
}
