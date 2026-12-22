import { createHash } from "node:crypto";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
	acpEntryWrapperSource,
	bunInvocation,
	createWorkDirectory,
	patchClaudeContextUsage,
	patchClaudeContextWindowProbe,
	patchClaudeFoldedPromptSettlement,
	patchClaudeHibernationCheck,
	patchClaudeMcpServers,
	patchClaudeBackgroundTasks,
	patchClaudeCompactionStatus,
	patchClaudeRetryDetails,
	patchClaudeStaleIdleDebt,
	patchClaudeSteerSettlement,
	runtimeSourceFiles,
} from "./build-acp-runtime-helpers.mjs";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const frontendRoot = resolve(scriptsDir, "..");
const sourceDir = join(frontendRoot, "acp-runtime");
const outDir = join(frontendRoot, "resources", "acp-runtime");

const platform = { darwin: "darwin", linux: "linux", win32: "win" }[process.platform];
const arch = { x64: "x64", arm64: "arm64" }[process.arch];
if (!platform || !arch) {
	throw new Error(`ACP runtime packaging is unsupported on ${process.platform}/${process.arch}`);
}

const bunVersionResult = spawnSync(bunInvocation(["--version"]).command, ["--version"], {
	encoding: "utf8",
	windowsHide: true,
});
if (bunVersionResult.error || bunVersionResult.status !== 0) {
	throw new Error(`bun is required to build the ACP runtime: ${bunVersionResult.error?.message ?? bunVersionResult.stderr}`);
}
const bunVersion = bunVersionResult.stdout.trim();

const runtimeSources = runtimeSourceFiles();
const signature = createHash("sha256");
for (const source of runtimeSources) {
	signature.update(readFileSync(join(sourceDir, source)));
}
const buildSignature = signature
	.update(readFileSync(fileURLToPath(import.meta.url)))
	.update(readFileSync(join(scriptsDir, "build-acp-runtime-helpers.mjs")))
	.update(`bun=${bunVersion};platform=${platform};arch=${arch};mode=bun-compile-aot`)
	.digest("hex");
const markerPath = join(outDir, ".ao-acp-runtime.json");
const binaryName = process.platform === "win32" ? "claude-agent-acp.exe" : "claude-agent-acp";
const compiledBinary = join(outDir, binaryName);
if (existsSync(markerPath) && existsSync(compiledBinary)) {
	const marker = JSON.parse(readFileSync(markerPath, "utf8"));
	if (marker.signature === buildSignature) process.exit(0);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const workDir = createWorkDirectory(outDir);
try {
	for (const source of runtimeSources) {
		cpSync(join(sourceDir, source), join(workDir, source));
	}

	const install = bunInvocation([
		"install",
		"--frozen-lockfile",
		"--production",
		"--omit=optional",
		"--ignore-scripts",
	]);
	run(install.command, install.args, { cwd: workDir });

	const claudeEntry = join(
		workDir,
		"node_modules",
		"@agentclientprotocol",
		"claude-agent-acp",
		"dist",
		"index.js",
	);
	const claudeAdapter = join(
		workDir,
		"node_modules",
		"@agentclientprotocol",
		"claude-agent-acp",
		"dist",
		"acp-agent.js",
	);
	patchClaudeRetryDetails(claudeAdapter);
	patchClaudeContextUsage(claudeAdapter);
	patchClaudeContextWindowProbe(claudeAdapter);
	patchClaudeHibernationCheck(claudeAdapter);
	patchClaudeMcpServers(claudeAdapter);
	patchClaudeBackgroundTasks(claudeAdapter);
	patchClaudeFoldedPromptSettlement(claudeAdapter);
	patchClaudeStaleIdleDebt(claudeAdapter);
	patchClaudeSteerSettlement(claudeAdapter);
	patchClaudeCompactionStatus(claudeAdapter);

	const anthropicDir = join(workDir, "node_modules", "@anthropic-ai");
	const nativeClaudePackages = [
		"claude-agent-sdk-darwin-arm64",
		"claude-agent-sdk-darwin-x64",
		"claude-agent-sdk-linux-arm64",
		"claude-agent-sdk-linux-arm64-musl",
		"claude-agent-sdk-linux-x64",
		"claude-agent-sdk-linux-x64-musl",
		"claude-agent-sdk-win32-arm64",
		"claude-agent-sdk-win32-x64",
	];
	for (const name of nativeClaudePackages) {
		rmSync(join(anthropicDir, name), { recursive: true, force: true });
	}
	for (const name of nativeClaudePackages) {
		if (existsSync(join(anthropicDir, name))) {
			throw new Error(`ACP runtime contains packaged Claude Code dependency ${name}`);
		}
	}

	if (!existsSync(claudeEntry)) {
		throw new Error(`claude-agent-acp entry missing at ${claudeEntry}`);
	}
	const wrapperEntry = join(workDir, ".ao-claude-agent-acp-entry.mjs");
	writeFileSync(wrapperEntry, acpEntryWrapperSource());

	const compile = bunInvocation([
		"compile",
		"--trim",
		"--production",
		wrapperEntry,
		"--outfile",
		compiledBinary,
	]);
	run(compile.command, compile.args, { cwd: workDir });
	if (process.platform !== "win32") chmodSync(compiledBinary, 0o755);
	run(compiledBinary, ["--version"]);
} finally {
	rmSync(workDir, { recursive: true, force: true });
}

writeFileSync(
	markerPath,
	`${JSON.stringify({ signature: buildSignature, bun: bunVersion, mode: "bun-compile-aot" }, null, 2)}\n`,
);

function run(command, args, options = {}) {
	const result = spawnSync(command, args, { stdio: "inherit", windowsHide: true, ...options });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`${command} exited ${result.status}`);
}
