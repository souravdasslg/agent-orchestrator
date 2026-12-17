#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function findFreePort() {
	return new Promise((resolvePort, reject) => {
		const srv = createServer();
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			srv.close(() => resolvePort(port));
		});
		srv.on("error", reject);
	});
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const frontendDir = resolve(root, "frontend");
const backendDir = resolve(root, "backend");

export const PRODUCT_NAME_RE = /Agent Orchestrator|Orchestrator(?:\.inc)?|\bAO\b/;

// Explicit exemptions: plan identity values, concept terms, internal logs/headers, and agent-facing text only.
export const STATIC_EXEMPTIONS = [
	{
		reason: "identity: bundle, installer, app path, and dictation helper executable",
		re: /Agent Orchestrator(?:\.app| Setup|-\$\{version\})|Orchestrator\.app|dictation-helper\/Orchestrator\.app|Contents\/MacOS\/Orchestrator|Programs[\\/]Agent Orchestrator|\/Applications\/Agent Orchestrator\.app|\/\\\/Agent Orchestrator\[\.\]app/,
	},
	{ reason: "identity: forge packager name, bundle/app display constant, or XML executable", re: /^(?:Agent Orchestrator|Orchestrator|<string>Orchestrator<\/string>)$/ },
	{ reason: "identity: safeStorage app.setName key (preserves macOS Keychain logins)", re: /^Orchestrator\.inc(?: \(dev\))?$/ },
	{ reason: "identity: HTTP headers and User-Agent", re: /^(?:Agent-Orchestrator|X-AO-[A-Za-z-]+)$/ },
	{ reason: "identity: repository URL, org, domain, scheme, env var, bundle id", re: /github\.com\/(?:OrchestratorInc|Untrivial-ai|aoagents)\/agent-orchestrator|aoagents\.dev|orchestrator\.inc|AO_[A-Z0-9_]+|VITE_AO_[A-Z0-9_]+|dev\.agent-orchestrator/ },
	{ reason: "identity: Chrome extension listed name", re: /Orchestrator Browser Bridge/ },
	{ reason: "identity: legacy flat-file store import", re: /[Ll]egacy (?:Agent )?Orchestrator/ },
	{ reason: "identity: upstream Cloud / GitHub App / Account / Phone App external services", re: /Orchestrator Cloud|Orchestrator GitHub App|Orchestrator account|Orchestrator phone app|Sign in to Orchestrator Cloud|to Orchestrator Cloud|on Orchestrator Cloud|from Orchestrator Cloud|of Orchestrator Cloud|in Orchestrator Cloud|is not an Orchestrator Cloud|no Orchestrator Cloud|Orchestrator Cloud did not|Orchestrator Cloud answered|Orchestrator Cloud could not|Orchestrator Cloud unreachable|Orchestrator Cloud sign-in|Orchestrator Cloud session|Orchestrator Cloud host sync|Orchestrator Cloud control plane|Orchestrator Cloud repository|Orchestrator Cloud API keys|Orchestrator Cloud organization|Set VITE_WORKOS_CLIENT_ID and restart Orchestrator/ },
	{ reason: "internal: main-process console log prefix, Error class name, or diagnostic marker", re: /^AO:|^stale AO copy cleanup failed:|^OrchestratorSpawnError$|^AO preview$/ },
	{ reason: "concept: orchestrator agent/session role", re: /\b(?:orchestrator|Orchestrator) (?:agent|session|thread|model|mode|conversation|instructions|sandbox|prompt|chat|worker|board|rules|settings|state)\b|\bOpen orchestrator\b|\bSpawn orchestrator\b|\bOrchestrators\b/ },
	{
		reason: "agent-facing: browser automation, CDP, password-guard, and cloud-upload errors returned to coding agents (Decision 2)",
		re: /AGENT_BROWSER_|agent-browser|Orchestrator browser tab|Orchestrator tab\b|Orchestrator CDP endpoint|Orchestrator's browser automation|Orchestrator needs a shorter socket|Browser screenshot exceeded Orchestrator|exceeded Orchestrator's (?:size )?limit|is not enabled in Orchestrator:|is managed by Orchestrator:|Only snapshot diff is enabled in Orchestrator|ao browser|Orchestrator's shared browser|Orchestrator browser session closed|Browser\.close is not permitted for Orchestrator-owned previews|Orchestrator page debugger was released|CDP method is not permitted by Orchestrator:|No focused text field that Orchestrator can verify|This fill was not approved in Orchestrator|Orchestrator could not check whether a filled password|password or 2FA code Orchestrator filled|Orchestrator could not check whether focus is in a filled password|Keys cannot be sent to a field Orchestrator filled|holds a password Orchestrator filled|before Orchestrator could find the element|changed while Orchestrator was reading it|Orchestrator only uploads a folder|so Orchestrator does not upload it|holds Orchestrator's own data cannot be uploaded|so Orchestrator cannot tell whether to upload|which Orchestrator cannot upload yet|Run these from inside an AO session/,
	},
	{ reason: "third-party/minified/code token", re: /^AO$|^AO[A-Z0-9_-]*$|^\/AO\b|AO\/|\bAO_[a-z]/ },
];

export function isExempt(text) {
	return STATIC_EXEMPTIONS.some((rule) => rule.re.test(text));
}

function walkFiles(dir) {
	const out = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkFiles(full));
		else out.push(full);
	}
	return out;
}

async function extractJsStringLiterals(code) {
	const ts = (await import(pathToFileURL(resolve(frontendDir, "node_modules/typescript/lib/typescript.js")).href)).default;
	const sf = ts.createSourceFile("bundle.js", code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
	const literals = [];
	function visit(node) {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			literals.push(node.text);
		}
		ts.forEachChild(node, visit);
	}
	visit(sf);
	return literals;
}

function sweepLines(label, text, hits) {
	const lines = text.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || !PRODUCT_NAME_RE.test(line)) continue;
		if (isExempt(line)) continue;
		hits.push({ surface: label, line: i + 1, text: line.slice(0, 180) });
	}
}

async function sweepJsLiterals(label, code, hits) {
	const literals = await extractJsStringLiterals(code);
	const seen = new Set();
	for (const lit of literals) {
		const trimmed = lit.trim();
		if (!trimmed || seen.has(trimmed) || !PRODUCT_NAME_RE.test(trimmed)) continue;
		if (isExempt(trimmed)) continue;
		seen.add(trimmed);
		hits.push({ surface: label, line: 0, text: trimmed.slice(0, 180) });
	}
}

const tmpDir = mkdtempSync(resolve(tmpdir(), "bhq-brand-sweep-"));
const hits = [];
let subcommandsChecked = 0;
let servePid = null;

try {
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
	await sweepJsLiterals("built main.js", mainBundle, hits);

	const forkTray = readFileSync(resolve(frontendDir, "src/main/tray-catalog-fork.generated.ts"), "utf8");
	await sweepJsLiterals("tray-catalog-fork.generated.ts", forkTray, hits);

	const infoPlist = readFileSync(resolve(frontendDir, "assets/mac/en.lproj/InfoPlist.strings"), "utf8");
	sweepLines("InfoPlist.strings", infoPlist, hits);

	for (const file of walkFiles(resolve(frontendDir, "native"))) {
		const rel = relative(frontendDir, file);
		if (/Test|test|\.md$/i.test(rel)) continue;
		const src = readFileSync(file, "utf8");
		const codeOnly = src
			.split(/\r?\n/)
			.map((line) => (line.trim().startsWith("//") || line.trim().startsWith("# ") ? "" : line))
			.join("\n");
		sweepLines(rel, codeOnly, hits);
	}

	const forgeSrc = readFileSync(resolve(frontendDir, "forge.config.ts"), "utf8");
	await sweepJsLiterals("forge.config.ts", forgeSrc, hits);

	const aoBin = resolve(tmpDir, "ao");
	const dataDir = resolve(tmpDir, "data");
	const runFile = resolve(tmpDir, "running.json");
	mkdirSync(dataDir, { recursive: true });
	execFileSync("go", ["build", "-o", aoBin, "./cmd/ao"], {
		cwd: backendDir,
		env: { ...process.env, GOPROXY: process.env.GOPROXY ?? "off" },
		stdio: "pipe",
	});
	const cliEnv = {
		...process.env,
		AO_DATA_DIR: dataDir,
		AO_RUN_FILE: runFile,
		DO_NOT_TRACK: "1",
	};
	const runAo = (args) =>
		execFileSync(aoBin, args, {
			cwd: tmpDir,
			env: cliEnv,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});

	const visited = new Set();
	function walkCommand(pathArgs) {
		const key = pathArgs.join(" ");
		if (visited.has(key)) return;
		visited.add(key);
		const help = runAo([...pathArgs, "--help"]);
		subcommandsChecked += 1;
		sweepLines(`ao ${key ? `${key} ` : ""}--help`, help, hits);
		const cmdSection = (help.split("Available Commands:\n")[1] ?? "").split("\n\n")[0] ?? "";
		const children = [...cmdSection.matchAll(/^\s{2}([a-z][a-z0-9-]+)\s+/gm)].map((m) => m[1]);
		for (const child of children) {
			if (child === "help" || child === "completion") continue;
			walkCommand([...pathArgs, child]);
		}
	}
	walkCommand([]);

	const serviceStatus = runAo(["service", "status"]);
	sweepLines("ao service status", serviceStatus, hits);

	const servePort = await findFreePort();
	try {
		const serveOut = execFileSync(aoBin, ["serve", "--port", String(servePort), "--timeout", "20s"], {
			cwd: tmpDir,
			env: cliEnv,
			encoding: "utf8",
			timeout: 30_000,
			stdio: ["ignore", "pipe", "pipe"],
		});
		sweepLines("ao serve", serveOut, hits);
		const pidMatch = serveOut.match(/pid (\d+)/);
		if (pidMatch) servePid = Number.parseInt(pidMatch[1], 10);
	} finally {
		try {
			execFileSync(aoBin, ["stop"], { cwd: tmpDir, env: cliEnv, stdio: "ignore", timeout: 10_000 });
		} catch {
			if (servePid) {
				try {
					process.kill(servePid, "SIGTERM");
				} catch {
					// already exited
				}
			}
		}
	}

	console.log(
		`brand-sweep: scanned main.js (${mainBundle.length} B), tray-catalog-fork, InfoPlist, native/, forge.config.ts, ${subcommandsChecked} CLI --help commands, ao serve, and ao service status`,
	);
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}

if (hits.length > 0) {
	console.error(`brand-sweep FAILED (${hits.length} hit(s)):`);
	for (const hit of hits) {
		console.error(`  - [${hit.surface}${hit.line ? `:${hit.line}` : ""}] ${hit.text}`);
	}
	process.exit(1);
}
console.log("brand-sweep: clean (0 product-name leaks)");
