import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const directory = "frontend/src/renderer/i18n";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const base = git("merge-base", "HEAD", "upstream/main").trim();
const checking = process.argv.includes("--check");
const plans = readdirSync(`${root}${directory}`).filter((name) => name.endsWith(".json")).map((name) => {
	const file = `${directory}/${name}`;
	const overlayFile = `${directory}/fork/${name}`;
	const upstreamText = git("show", `${base}:${file}`);
	const upstream = JSON.parse(upstreamText);
	const currentText = readFileSync(`${root}${file}`, "utf8");
	const current = JSON.parse(currentText);
	let overlay = {};
	try {
		overlay = JSON.parse(readFileSync(`${root}${overlayFile}`, "utf8"));
	} catch (error) {
		if (checking || error.code !== "ENOENT") throw error;
	}
	for (const key of Object.keys(upstream)) {
		if (!isDeepStrictEqual(upstream[key], current[key])) throw new Error(`${file}: upstream value changed: ${key}`);
		if (Object.hasOwn(overlay, key)) throw new Error(`${overlayFile}: overlaps upstream: ${key}`);
	}
	if (checking && upstreamText !== currentText) throw new Error(`${file}: differs from ${base}`);
	for (const [key, value] of Object.entries(current)) {
		if (Object.hasOwn(upstream, key)) continue;
		if (Object.hasOwn(overlay, key)) throw new Error(`${file}: duplicate overlay key: ${key}`);
		overlay[key] = value;
	}
	return { file, overlayFile, upstreamText, overlay };
});

const allKeys = new Set(plans.flatMap(({ overlay }) => Object.keys(overlay)));
for (const { overlayFile, overlay } of plans) {
	for (const key of allKeys) {
		if (!Object.hasOwn(overlay, key) && !(/_(few|many)$/.test(key) && Object.hasOwn(overlay, key.replace(/_(few|many)$/, "_other")))) {
			throw new Error(`${overlayFile}: missing ${key}`);
		}
	}
}

if (!checking) {
	mkdirSync(`${root}${directory}/fork`, { recursive: true });
	for (const { file, overlayFile, upstreamText, overlay } of plans) {
		writeFileSync(`${root}${file}`, upstreamText);
		writeFileSync(`${root}${overlayFile}`, `${JSON.stringify(overlay, null, "\t")}\n`);
	}
}
console.log(`${plans.length} catalogs, ${allKeys.size} fork keys (including locale-specific plural forms); upstream base ${base}`);
