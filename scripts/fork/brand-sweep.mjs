#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontendDir = resolve(root, "frontend");
const backendDir = resolve(root, "backend");
const failures = [];

function check(label, condition, detail) {
	if (!condition) {
		failures.push(`${label}: ${detail}`);
	}
}

const tmpDir = mkdtempSync(resolve(tmpdir(), "bhq-brand-sweep-"));

try {
	// 1. Build main bundle with VITE_AO_SHELL=1 into a temp folder and sweep it.
	const mainOutDir = resolve(tmpDir, "main");
	const prevShell = process.env.VITE_AO_SHELL;
	process.env.VITE_AO_SHELL = "1";
	const prevCwd = process.cwd();
	process.chdir(frontendDir);
	try {
		const { build } = await import(pathToFileURL(resolve(frontendDir, "node_modules/vite/dist/node/index.js")).href);
		await build({
			configFile: resolve(frontendDir, "vite.main.config.ts"),
			logLevel: "error",
			build: {
				outDir: mainOutDir,
				emptyOutDir: true,
				ssr: true,
				lib: {
					entry: resolve(frontendDir, "src/main.ts"),
					formats: ["cjs"],
					fileName: () => "main.js",
				},
				rollupOptions: {
					external: ["electron", "better-sqlite3"],
				},
			},
		});
	} finally {
		process.chdir(prevCwd);
		if (prevShell === undefined) delete process.env.VITE_AO_SHELL;
		else process.env.VITE_AO_SHELL = prevShell;
	}
	const mainBundle = readFileSync(resolve(mainOutDir, "main.js"), "utf8");
	check("main bundle", mainBundle.includes("Builder HQ"), 'missing "Builder HQ"');
	check("main bundle", mainBundle.includes("Show Builder HQ"), 'missing "Show Builder HQ"');
	check("main bundle", mainBundle.includes("Quit Builder HQ Completely"), 'missing "Quit Builder HQ Completely"');
	check("main bundle", !mainBundle.includes("Show Orchestrator"), 'still contains "Show Orchestrator"');
	check("main bundle", !mainBundle.includes("Quit Orchestrator Completely"), 'still contains "Quit Orchestrator Completely"');

	const brandText = JSON.parse(readFileSync(resolve(frontendDir, "src/renderer/fork/brand-text.json"), "utf8"));
	for (const entry of brandText) {
		if (!entry.file.startsWith("src/main") && !entry.file.startsWith("src/shared")) continue;
		// Skip patterns that include JS syntax quotes or template expressions that Vite minifies differently.
		if (entry.from.includes("${") || entry.from.startsWith(":") || entry.from.startsWith('"') || entry.from.startsWith("title:")) continue;
		check("main bundle", !mainBundle.includes(entry.from), `unreplaced brand-text literal in main.js: ${entry.from}`);
	}

	// 2. Tray catalog, InfoPlist.strings, native helpers, and forge display names.
	const forkTrayPart = readFileSync(resolve(frontendDir, "src/main/tray-catalog-fork.generated.ts"), "utf8");
	check("tray catalog", forkTrayPart.includes("Show Builder HQ"), 'tray-catalog-fork missing "Show Builder HQ"');
	check("tray catalog", !forkTrayPart.includes("Orchestrator"), 'tray-catalog-fork still mentions "Orchestrator"');

	const infoPlist = readFileSync(resolve(frontendDir, "assets/mac/en.lproj/InfoPlist.strings"), "utf8");
	check("InfoPlist.strings", infoPlist.includes('"Builder HQ"'), 'missing "Builder HQ"');
	check("InfoPlist.strings", !infoPlist.includes("Orchestrator"), 'still mentions "Orchestrator"');

	for (const rel of [
		"native/update-helper/main.swift",
		"native/update-helper/UpdateProgressState.swift",
		"native/wake-helper/main.swift",
		"native/wake-helper/WakeLowPower.swift",
		"native/dictation-helper/main.swift",
	]) {
		const src = readFileSync(resolve(frontendDir, rel), "utf8");
		// Ignore comment-only lines.
		const codeLines = src.split(/\r?\n/).filter((line) => !line.trim().startsWith("//"));
		const hit = codeLines.find((line) => /\bOrchestrator\b/.test(line));
		check(rel, !hit, `found "Orchestrator" in code line: ${hit?.trim()}`);
	}

	const dictationPlist = readFileSync(resolve(frontendDir, "native/dictation-helper/Info.plist"), "utf8");
	check("dictation-helper/Info.plist", dictationPlist.includes("<string>Builder HQ</string>"), "missing Builder HQ display name");
	check(
		"dictation-helper/Info.plist",
		dictationPlist.includes("<string>dev.agent-orchestrator.desktop.dictation</string>"),
		"dictation helper bundle id must stay unchanged",
	);
	const dictationLines = dictationPlist.split(/\r?\n/);
	for (let i = 0; i < dictationLines.length; i++) {
		if (dictationLines[i].includes("Orchestrator") && !dictationLines[i - 1]?.includes("CFBundleExecutable")) {
			failures.push(`dictation-helper/Info.plist:${i + 1}: unexpected "Orchestrator": ${dictationLines[i].trim()}`);
		}
	}

	const forgeConfig = readFileSync(resolve(frontendDir, "forge.config.ts"), "utf8");
	check("forge.config.ts", forgeConfig.includes('WINDOWS_DISPLAY_NAME = "Builder HQ"'), "WINDOWS_DISPLAY_NAME not Builder HQ");
	check("forge.config.ts", forgeConfig.includes('name: "Builder HQ authentication callback"'), "AUTH_PROTOCOL name not Builder HQ");
	check("forge.config.ts", forgeConfig.includes('name: "Builder HQ session link"'), "SESSION_PROTOCOL name not Builder HQ");
	check("forge.config.ts", forgeConfig.includes("Builder HQ turns your speech into message text."), "speech prompt not Builder HQ");
	check("forge.config.ts", forgeConfig.includes("Builder HQ uses the microphone"), "mic prompt not Builder HQ");
	check("forge.config.ts", forgeConfig.includes('const PACKAGER_NAME = "Agent Orchestrator"'), "PACKAGER_NAME must stay unchanged");
	check("forge.config.ts", forgeConfig.includes('const EXECUTABLE_NAME = "agent-orchestrator"'), "EXECUTABLE_NAME must stay unchanged");

	// 3. CLI binary help and service output against a temporary AO_DATA_DIR (never ~/.ao).
	const aoBin = resolve(tmpDir, "ao");
	const dataDir = resolve(tmpDir, "data");
	mkdirSync(dataDir, { recursive: true });
	execFileSync("go", ["build", "-o", aoBin, "./cmd/ao"], {
		cwd: backendDir,
		env: { ...process.env, GOPROXY: "off" },
		stdio: "pipe",
	});
	const cliEnv = {
		...process.env,
		AO_DATA_DIR: dataDir,
		AO_RUN_FILE: resolve(tmpDir, "running.json"),
		DO_NOT_TRACK: "1",
	};
	const runAo = (args) =>
		execFileSync(aoBin, args, {
			cwd: tmpDir,
			env: cliEnv,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});

	const rootHelp = runAo(["--help"]);
	check("ao --help", rootHelp.includes("Builder HQ manages the local daemon"), 'missing "Builder HQ manages the local daemon"');
	check("ao --help", !/\bAgent Orchestrator\b/.test(rootHelp), 'contains "Agent Orchestrator"');

	for (const sub of ["start", "serve", "service"]) {
		const help = runAo([sub, "--help"]);
		check(`ao ${sub} --help`, help.includes("Builder HQ"), `missing "Builder HQ" in ao ${sub} --help`);
		const badLine = help
			.split(/\r?\n/)
			.find((line) => /\bOrchestrator\b/.test(line) && !line.includes("Orchestrator Cloud"));
		check(`ao ${sub} --help`, !badLine, `stray product name: ${badLine?.trim()}`);
	}

	const serviceStatus = runAo(["service", "status"]);
	check("ao service status", serviceStatus.includes("Builder HQ service"), `missing "Builder HQ service": ${serviceStatus}`);
	check("ao service status", !/\bOrchestrator\b/.test(serviceStatus), `contains "Orchestrator": ${serviceStatus}`);

	// Walk every top-level subcommand's --help to make sure none crashes and root help commands stay clean.
	const cmdSection = (rootHelp.split("Available Commands:\n")[1] ?? "").split("\n\n")[0] ?? "";
	const subcommands = [...cmdSection.matchAll(/^\s{2}([a-z][a-z0-9-]+)\s+/gm)].map((m) => m[1]);
	for (const sub of subcommands) {
		if (sub === "help") continue;
		runAo([sub, "--help"]);
	}
	console.log(
		`brand-sweep: checked main.js (${mainBundle.length} bytes), tray catalog, InfoPlist, 6 native helper files, forge.config.ts, and ${subcommands.length} CLI subcommands`,
	);
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}

if (failures.length > 0) {
	console.error(`brand-sweep FAILED (${failures.length} issue(s)):\n  - ${failures.join("\n  - ")}`);
	process.exit(1);
}
console.log("brand-sweep: clean (0 product-name leaks)");
