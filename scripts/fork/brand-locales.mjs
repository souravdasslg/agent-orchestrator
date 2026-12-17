#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const i18nDir = resolve(root, "frontend/src/renderer/i18n");
const forkI18nDir = resolve(i18nDir, "fork");
const brandDir = resolve(forkI18nDir, "brand");
const keysPath = resolve(forkI18nDir, "brand-keys.json");
const trayUpstreamPath = resolve(root, "frontend/src/main/tray-catalog.generated.ts");
const trayForkPath = resolve(root, "frontend/src/main/tray-catalog-fork.generated.ts");

export const LOCALES = ["en", "zh-CN", "ja", "ko", "es", "fr", "de", "pt-BR", "ru", "tr"];
export const CANDIDATE_RE = /Agent Orchestrator|Orchestrator\.inc|Orchestrator|orchestrator|\bAO\b/;
export const PLURAL_SIBLING_SUFFIXES = ["_zero", "_one", "_two", "_few", "_many", "_other"];

export function loadAllUpstreamCatalogs() {
	const catalogs = {};
	for (const locale of LOCALES) {
		catalogs[locale] = JSON.parse(readFileSync(resolve(i18nDir, `${locale}.json`), "utf8"));
	}
	return catalogs;
}

export function pluralBaseOf(key) {
	const match = key.match(/^(.+)_(zero|one|two|few|many|other)$/);
	return match ? match[1] : null;
}

export function findCandidateKeysAcrossLocales(catalogs) {
	const enKeys = new Set(Object.keys(catalogs.en));
	const candidates = new Set();
	for (const locale of LOCALES) {
		for (const [key, value] of Object.entries(catalogs[locale])) {
			const text = Array.isArray(value) ? value.join(" ") : String(value);
			if (!CANDIDATE_RE.test(text)) continue;
			if (enKeys.has(key)) {
				candidates.add(key);
			} else {
				const base = pluralBaseOf(key);
				if (base && enKeys.has(`${base}_other`)) {
					candidates.add(`${base}_other`);
				}
			}
		}
	}
	return [...candidates];
}

export function checkClassificationCoverage(catalogs, brandKeys) {
	const candidates = findCandidateKeysAcrossLocales(catalogs);
	const unclassified = candidates.filter((key) => !Object.hasOwn(brandKeys, key));
	const invalid = [];
	const deleted = [];
	const drifted = [];
	for (const [key, entry] of Object.entries(brandKeys)) {
		if (!["product", "concept", "hidden"].includes(entry?.class)) {
			invalid.push(key);
			continue;
		}
		if (!Object.hasOwn(catalogs.en, key)) {
			deleted.push(key);
			continue;
		}
		if (entry.source !== undefined && JSON.stringify(catalogs.en[key]) !== JSON.stringify(entry.source)) {
			drifted.push(`${key} (en source changed)`);
		}
		if (entry.manual && entry.manualSources) {
			for (const [locale, expectedSource] of Object.entries(entry.manualSources)) {
				if (JSON.stringify(catalogs[locale]?.[key]) !== JSON.stringify(expectedSource)) {
					drifted.push(`${key} (${locale} source changed)`);
				}
			}
		}
	}
	return { candidates, unclassified, invalid, deleted, drifted };
}

export function applyBrandReplacement(text, locale, enSource = null) {
	const isEnglishSource = locale === "en" || (enSource !== null && text === enSource);
	let out = text
		.replace(/\bAgent Orchestrator\b/g, "Builder HQ")
		.replace(/\bOrchestrator\.inc\b/g, "Builder HQ")
		.replace(/\bOrchestrator\b/g, "Builder HQ")
		.replace(/\bAO\b/g, "Builder HQ");

	if (isEnglishSource) {
		out = out.replace(/\ban Builder HQ\b/g, "a Builder HQ").replace(/\bAn Builder HQ\b/g, "A Builder HQ");
	}
	if (locale === "fr") {
		out = out
			.replace(/\b([Dd])['’]Builder HQ/g, "$1e Builder HQ")
			.replace(/(\w*qu)['’]Builder HQ/gi, "$1e Builder HQ");
	}
	if (locale === "de") {
		out = out.replace(/Builder HQ-(?=\p{Lu})/gu, "Builder-HQ-");
	}
	if (locale === "tr") {
		const end = "(?![A-Za-zÇĞİÖŞÜçğıöşü])";
		out = out
			.replace(new RegExp(`Builder HQ['’](?:yunkini|ınkini|inkini|unkini)${end}`, "g"), "Builder HQ'nunkini")
			.replace(new RegExp(`Builder HQ['’](?:yun|un|ın|in)${end}`, "g"), "Builder HQ'nun")
			.replace(new RegExp(`Builder HQ['’](?:ı|i)${end}`, "g"), "Builder HQ'yu")
			.replace(new RegExp(`Builder HQ['’](?:a|e)${end}`, "g"), "Builder HQ'ya")
			.replace(new RegExp(`Builder HQ['’](?:de|te)${end}`, "g"), "Builder HQ'da")
			.replace(new RegExp(`Builder HQ['’](?:den|ten)${end}`, "g"), "Builder HQ'dan");
	}
	return out;
}

export function productKeysForLocale(brandKeys, localeCatalog) {
	const out = [];
	const seen = new Set();
	for (const [key, entry] of Object.entries(brandKeys)) {
		if (entry.class !== "product") continue;
		if (Object.hasOwn(localeCatalog, key) && !seen.has(key)) {
			seen.add(key);
			out.push({ key, entry });
		}
		const base = pluralBaseOf(key);
		if (base) {
			for (const suffix of PLURAL_SIBLING_SUFFIXES) {
				const sibling = `${base}${suffix}`;
				if (Object.hasOwn(localeCatalog, sibling) && !seen.has(sibling)) {
					seen.add(sibling);
					out.push({ key: sibling, entry: brandKeys[sibling] ?? entry });
				}
			}
		}
	}
	return out;
}

function buildForkTrayCatalogSource(catalogs, brandByLocale) {
	const upstreamText = readFileSync(trayUpstreamPath, "utf8");
	const keysMatch = upstreamText.match(/export const TRAY_MESSAGE_KEYS = (\[[\s\S]*?\]) as const;/);
	if (!keysMatch) throw new Error("Could not parse TRAY_MESSAGE_KEYS from tray-catalog.generated.ts");
	const keys = JSON.parse(keysMatch[1]);
	const forkCatalogs = {};
	for (const locale of LOCALES) {
		const forkOverlay = JSON.parse(readFileSync(resolve(forkI18nDir, `${locale}.json`), "utf8"));
		const merged = { ...catalogs[locale], ...forkOverlay, ...brandByLocale[locale] };
		forkCatalogs[locale] = {};
		for (const key of keys) {
			if (typeof merged[key] !== "string") throw new Error(`${locale} missing tray key "${key}"`);
			forkCatalogs[locale][key] = merged[key];
		}
		for (const key of keys.filter((k) => k.endsWith("_other"))) {
			const base = key.slice(0, -"_other".length);
			for (const form of ["zero", "two", "few", "many"]) {
				if (typeof merged[`${base}_${form}`] === "string") {
					forkCatalogs[locale][`${base}_${form}`] = merged[`${base}_${form}`];
				}
			}
		}
	}
	return `// Generated by scripts/fork/brand-locales.mjs with fork brand overlays. Do not edit.
import type { AppLocale } from "../shared/ui-locale";
import type { TrayMessageKey } from "./tray-catalog.generated";

export type { TrayMessageKey };
export const trayCatalogs: Record<AppLocale, Record<TrayMessageKey, string> & Partial<Record<string, string>>> = ${JSON.stringify(forkCatalogs, null, "\t")};
`;
}

export function generateBrandCatalogs({ check = false } = {}) {
	const catalogs = loadAllUpstreamCatalogs();
	const brandKeys = JSON.parse(readFileSync(keysPath, "utf8"));
	const { unclassified, invalid, deleted, drifted } = checkClassificationCoverage(catalogs, brandKeys);
	if (unclassified.length > 0) {
		throw new Error(`Unclassified product-name keys across locales (${unclassified.length}):\n  ${unclassified.join("\n  ")}`);
	}
	if (invalid.length > 0) {
		throw new Error(`Invalid classification entries in brand-keys.json: ${invalid.join(", ")}`);
	}
	if (deleted.length > 0) {
		throw new Error(`Deleted upstream keys still in brand-keys.json: ${deleted.join(", ")}`);
	}
	if (drifted.length > 0) {
		throw new Error(`Upstream source text changed for classified keys:\n  ${drifted.join("\n  ")}`);
	}

	if (!check) mkdirSync(brandDir, { recursive: true });

	const drift = [];
	const brandByLocale = {};
	for (const locale of LOCALES) {
		const catalog = catalogs[locale];
		const out = {};
		for (const { key, entry } of productKeysForLocale(brandKeys, catalog)) {
			const manualValue = entry.manual && entry.overrides?.[locale];
			if (manualValue !== undefined) {
				out[key] = manualValue;
			} else {
				const raw = catalog[key];
				const enRaw = catalogs.en[key];
				out[key] = Array.isArray(raw)
					? raw.map((item, idx) => applyBrandReplacement(String(item), locale, Array.isArray(enRaw) ? String(enRaw[idx] ?? "") : null))
					: applyBrandReplacement(String(raw), locale, typeof enRaw === "string" ? enRaw : null);
			}
		}
		brandByLocale[locale] = out;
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

	const traySource = buildForkTrayCatalogSource(catalogs, brandByLocale);
	if (check) {
		let existingTray = "";
		try {
			existingTray = readFileSync(trayForkPath, "utf8");
		} catch {
			existingTray = "";
		}
		if (existingTray !== traySource) drift.push("src/main/tray-catalog-fork.generated.ts");
	} else {
		writeFileSync(trayForkPath, traySource);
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
