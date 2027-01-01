import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauriDir = join(frontendDir, "src-tauri");
const binaryName = "agent-orchestrator-tauri";
const rendererUrl = "http://localhost:5173";

// Dev state stays apart from the installed app and from the Electron dev app (~/.ao/dev, port 3002).
const devDir = join(homedir(), ".ao", "dev", "tauri");
const dataDir = process.env.AO_DATA_DIR?.trim() || join(devDir, "data");
const env = {
	...process.env,
	PATH: ["/opt/homebrew/opt/rustup/bin", join(homedir(), ".cargo", "bin"), process.env.PATH].filter(Boolean).join(":"),
	VITE_AO_SHELL: process.env.VITE_AO_SHELL ?? "1",
	AO_DATA_DIR: dataDir,
	AO_RUN_FILE: process.env.AO_RUN_FILE?.trim() || join(dataDir, "running.json"),
	AO_PORT: process.env.AO_PORT?.trim() || "3003",
	AO_DAEMON_BIN: join(frontendDir, "daemon", process.platform === "win32" ? "ao.exe" : "ao"),
	AO_ACP_RUNTIME_DIR: process.env.AO_ACP_RUNTIME_DIR ?? join(frontendDir, "resources", "acp-runtime"),
	AO_WAKE_HELPER: process.env.AO_WAKE_HELPER ?? join(frontendDir, "wake-helper", "ao-wake"),
};

async function waitForRenderer() {
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
		if (await fetch(rendererUrl).then((res) => res.ok, () => false)) return;
		await new Promise((done) => setTimeout(done, 200));
	}
	throw new Error(`Timed out waiting for the Vite dev server at ${rendererUrl}`);
}

// macOS gives a bare executable no name, icon or bundle ID, so run it from a small dev bundle.
function devExecutable() {
	const built = join(tauriDir, "target", "debug", process.platform === "win32" ? `${binaryName}.exe` : binaryName);
	if (process.platform !== "darwin") return built;
	const contents = join(tauriDir, "target", "debug", "Builder HQ Tauri Dev.app", "Contents");
	mkdirSync(join(contents, "MacOS"), { recursive: true });
	mkdirSync(join(contents, "Resources"), { recursive: true });
	copyFileSync(join(frontendDir, "assets", "fork", "icon.icns"), join(contents, "Resources", "icon.icns"));
	writeFileSync(join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>CFBundleExecutable</key><string>${binaryName}</string>
	<key>CFBundleIdentifier</key><string>dev.agent-orchestrator.desktop.tauri-dev</string>
	<key>CFBundleName</key><string>Builder HQ Tauri Dev</string>
	<key>CFBundleIconFile</key><string>icon</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>NSHighResolutionCapable</key><true/>
	<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
`);
	const executable = join(contents, "MacOS", binaryName);
	copyFileSync(built, executable);
	const signed = spawnSync("codesign", ["--force", "--sign", "-", join(contents, "..")], { encoding: "utf8" });
	if (signed.status !== 0) throw new Error(`Signing the dev app failed: ${signed.stderr}`);
	return executable;
}

const children = [];
function run(command, args, cwd) {
	const child = spawn(command, args, { cwd, env, stdio: "inherit" });
	children.push(child);
	return child;
}
function stop(code) {
	for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
	process.exit(code);
}
process.on("SIGINT", () => stop(130));
process.on("SIGTERM", () => stop(143));

try {
	const build = spawnSync("cargo", ["build"], { cwd: tauriDir, env, stdio: "inherit" });
	if (build.status !== 0) stop(build.status ?? 1);
	console.log(`[dev:tauri] data ${env.AO_DATA_DIR}, daemon port ${env.AO_PORT}`);
	run(process.execPath, [join(frontendDir, "node_modules/vite/bin/vite.js"), "--config", join(frontendDir, "vite.renderer.config.ts"), "--port", "5173", "--strictPort"], frontendDir)
		.once("exit", (code) => stop(code ?? 1));
	await waitForRenderer();
	run(devExecutable(), [], tauriDir).once("exit", (code) => stop(code ?? 0));
} catch (error) {
	console.error(error);
	stop(1);
}
