import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { filesMatchingUpstream, gitIn, resolveRepoRoot, resolveUpstreamBase } from "./git-base.mjs";

const argVal = (flag) => {
	const idx = process.argv.indexOf(flag);
	return idx !== -1 ? process.argv[idx + 1] : undefined;
};

const root = resolveRepoRoot(argVal("--root"));
const directory = "frontend/src/renderer/i18n";
const base = resolveUpstreamBase(root, argVal("--base"));
const checking = process.argv.includes("--check");
const names = readdirSync(resolve(root, directory)).filter((name) => name.endsWith(".json"));
const matchingTip = filesMatchingUpstream(root, names.map((name) => `${directory}/${name}`));
const plans = names.map((name) => {
	const file = `${directory}/${name}`;
	const overlayFile = `${directory}/fork/${name}`;
	const upstreamText = gitIn(root, ["show", `${base}:${file}`]);
	const upstream = JSON.parse(upstreamText);
	const currentText = readFileSync(resolve(root, file), "utf8");
	const current = JSON.parse(currentText);
	const matchesTip = matchingTip.has(file);
	let overlay = {};
	try {
		overlay = JSON.parse(readFileSync(resolve(root, overlayFile), "utf8"));
	} catch (error) {
		if (checking || error.code !== "ENOENT") throw error;
	}
	if (!matchesTip) {
		for (const key of Object.keys(upstream)) {
			if (!isDeepStrictEqual(upstream[key], current[key])) throw new Error(`${file}: upstream value changed: ${key}`);
			if (Object.hasOwn(overlay, key)) throw new Error(`${overlayFile}: overlaps upstream: ${key}`);
		}
		if (checking && upstreamText.trimEnd() !== currentText.trimEnd()) throw new Error(`${file}: differs from ${base}`);
	} else {
		for (const key of Object.keys(current)) {
			if (Object.hasOwn(overlay, key)) throw new Error(`${overlayFile}: overlaps upstream: ${key}`);
		}
	}
	for (const [key, value] of Object.entries(current)) {
		if (Object.hasOwn(upstream, key) || matchesTip) continue;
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
	mkdirSync(resolve(root, directory, "fork"), { recursive: true });
	for (const { file, overlayFile, upstreamText, overlay } of plans) {
		writeFileSync(resolve(root, file), `${upstreamText.trimEnd()}\n`);
		writeFileSync(resolve(root, overlayFile), `${JSON.stringify(overlay, null, "\t")}\n`);
	}
}
console.log(`${plans.length} catalogs, ${allKeys.size} fork keys (including locale-specific plural forms); upstream base ${base}`);
