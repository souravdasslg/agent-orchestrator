#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const i18nDir = resolve(root, "frontend/src/renderer/i18n");
const forkI18nDir = resolve(i18nDir, "fork");
const brandDir = resolve(forkI18nDir, "brand");
const keysPath = resolve(forkI18nDir, "brand-keys.json");

export const LOCALES = ["en", "zh-CN", "ja", "ko", "es", "fr", "de", "pt-BR", "ru", "tr"];
export const CANDIDATE_RE = /Agent Orchestrator|Orchestrator\.inc|Orchestrator|\bAO\b/i;

export function findCandidateKeys(enCatalog) {
	return Object.entries(enCatalog)
		.filter(([, value]) => {
			const text = Array.isArray(value) ? value.join(" ") : String(value);
			return CANDIDATE_RE.test(text);
		})
		.map(([key]) => key);
}

export function checkClassificationCoverage(enCatalog, brandKeys) {
	const candidates = findCandidateKeys(enCatalog);
	const unclassified = candidates.filter((key) => !Object.hasOwn(brandKeys, key));
	const invalid = Object.entries(brandKeys)
		.filter(([, entry]) => !["product", "concept", "hidden"].includes(entry?.class))
		.map(([key]) => key);
	return { candidates, unclassified, invalid };
}

export function applyBrandReplacement(text, locale) {
	let out = text
		.replace(/\bAgent Orchestrator\b/g, "Builder HQ")
		.replace(/\bOrchestrator\.inc\b/g, "Builder HQ")
		.replace(/\bOrchestrator\b/g, "Builder HQ")
		.replace(/\bAO\b/g, "Builder HQ")
		.replace(/\ban Builder HQ\b/g, "a Builder HQ")
		.replace(/\bAn Builder HQ\b/g, "A Builder HQ");

	if (locale === "tr") {
		const end = "(?![A-Za-zÇĞİÖŞÜçğıöşü])";
		out = out
			.replace(new RegExp(`Builder HQ['’]yunkini${end}`, "g"), "Builder HQ'nunkini")
			.replace(new RegExp(`Builder HQ['’](?:yun|un|ın|in)${end}`, "g"), "Builder HQ'nun")
			.replace(new RegExp(`Builder HQ['’](?:ı|i)${end}`, "g"), "Builder HQ'yu")
			.replace(new RegExp(`Builder HQ['’](?:a|e)${end}`, "g"), "Builder HQ'ya")
			.replace(new RegExp(`Builder HQ['’](?:de|te)${end}`, "g"), "Builder HQ'da")
			.replace(new RegExp(`Builder HQ['’](?:den|ten)${end}`, "g"), "Builder HQ'dan");
	}
	return out;
}

export function generateBrandCatalogs({ check = false } = {}) {
	const enCatalog = JSON.parse(readFileSync(resolve(i18nDir, "en.json"), "utf8"));
	const brandKeys = JSON.parse(readFileSync(keysPath, "utf8"));
	const { unclassified, invalid } = checkClassificationCoverage(enCatalog, brandKeys);
	if (unclassified.length > 0) {
		throw new Error(`Unclassified product-name keys in en.json (${unclassified.length}):\n  ${unclassified.join("\n  ")}`);
	}
	if (invalid.length > 0) {
		throw new Error(`Invalid classification entries in brand-keys.json: ${invalid.join(", ")}`);
	}

	const productKeys = Object.entries(brandKeys)
		.filter(([, entry]) => entry.class === "product")
		.map(([key]) => key);

	if (!check) mkdirSync(brandDir, { recursive: true });

	const drift = [];
	for (const locale of LOCALES) {
		const catalog = JSON.parse(readFileSync(resolve(i18nDir, `${locale}.json`), "utf8"));
		const out = {};
		for (const key of productKeys) {
			if (!Object.hasOwn(catalog, key)) continue;
			const entry = brandKeys[key];
			const manualValue = entry.manual && entry.overrides?.[locale];
			if (manualValue !== undefined) {
				out[key] = manualValue;
			} else {
				const raw = catalog[key];
				out[key] = Array.isArray(raw)
					? raw.map((item) => applyBrandReplacement(String(item), locale))
					: applyBrandReplacement(String(raw), locale);
			}
		}
		const serialized = `${JSON.stringify(out, null, "\t")}\n`;
		const outPath = resolve(brandDir, `${locale}.json`);
		if (check) {
			let existing = "";
			try {
				existing = readFileSync(outPath, "utf8");
			} catch {
				existing = "";
			}
			if (existing !== serialized) drift.push(`brand/${locale}.json`);
		} else {
			writeFileSync(outPath, serialized);
		}
	}

	if (check && drift.length > 0) {
		throw new Error(`Brand locale overlays out of date (run node scripts/fork/brand-locales.mjs): ${drift.join(", ")}`);
	}
	const counts = { product: 0, concept: 0, hidden: 0 };
	for (const entry of Object.values(brandKeys)) counts[entry.class] += 1;
	return { counts, locales: LOCALES.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const check = process.argv.includes("--check");
	const { counts, locales } = generateBrandCatalogs({ check });
	console.log(
		`brand-locales: ${counts.product} product, ${counts.concept} concept, ${counts.hidden} hidden (${locales} locales)`,
	);
}
