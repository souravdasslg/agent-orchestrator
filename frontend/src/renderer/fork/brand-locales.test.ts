// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { trayCatalogs as forkTrayCatalogs } from "../../main/tray-catalog-fork.generated";
import { TRAY_MESSAGE_KEYS } from "../../main/tray-catalog.generated";
import { catalogFor } from "../i18n/all-messages";
import { withForkLocale } from "../i18n/fork/catalogs";
import { enMessages } from "../i18n/messages";
// @ts-expect-error plain ESM script without declaration file
import { checkClassificationCoverage, loadAllUpstreamCatalogs, LOCALES, PLURAL_SIBLING_SUFFIXES, pluralBaseOf, productKeysForLocale } from "../../../../scripts/fork/brand-locales.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const i18nDir = resolve(root, "frontend/src/renderer/i18n");

function extractMarkupTokens(text: string): string[] {
	const placeholders = text.match(/\{\{[^}]+\}\}/g) ?? [];
	const tags = text.match(/<\/?[a-zA-Z][^>]*>/g) ?? [];
	const code = text.match(/`[^`]+`/g) ?? [];
	return [...placeholders, ...tags, ...code].sort();
}

describe("brand locale overlay", () => {
	it("classifies every candidate key across all 10 locales with zero deleted or drifted sources", () => {
		const catalogs = loadAllUpstreamCatalogs();
		const brandKeys = JSON.parse(readFileSync(resolve(i18nDir, "fork/brand-keys.json"), "utf8"));
		const { unclassified, invalid, deleted, drifted } = checkClassificationCoverage(catalogs, brandKeys);
		expect(unclassified).toEqual([]);
		expect(invalid).toEqual([]);
		expect(deleted).toEqual([]);
		expect(drifted).toEqual([]);
	});

	it("writes Builder HQ overrides for every product key and plural sibling in all 10 locales, preserving markup and grammar", () => {
		const catalogs = loadAllUpstreamCatalogs();
		const brandKeys = JSON.parse(readFileSync(resolve(i18nDir, "fork/brand-keys.json"), "utf8"));

		for (const locale of LOCALES) {
			const upstream = catalogs[locale] as Record<string, string>;
			const brand = JSON.parse(readFileSync(resolve(i18nDir, `fork/brand/${locale}.json`), "utf8")) as Record<string, string>;
			const expectedEntries = productKeysForLocale(brandKeys, upstream) as Array<{ key: string; entry: { manual?: boolean } }>;

			for (const { key, entry } of expectedEntries) {
				expect(brand[key], `${locale}: ${key}`).toBeDefined();
				const text = String(brand[key]);
				const source = String(upstream[key]);
				if (/Orchestrator|\bAO\b/.test(source) && !entry.manual) {
					expect(text, `${locale}: ${key}`).toMatch(/Builder[ -]HQ/);
					expect(text, `${locale}: ${key}`).not.toMatch(/Orchestrator|\bAO\b/);
				}
				expect(extractMarkupTokens(text), `${locale}: ${key} markup/placeholder drift`).toEqual(extractMarkupTokens(source));

				if (locale === "fr") {
					expect(text, `${locale}: ${key} French elision`).not.toMatch(/\b(?:d|qu)['’]Builder HQ/i);
				}
				if (locale === "de") {
					expect(text, `${locale}: ${key} German article/compound`).not.toMatch(/\bwird a Builder HQ\b|Builder HQ-(?=\p{Lu})/u);
				}
				if (locale === "tr") {
					expect(text, `${locale}: ${key} Turkish suffix`).not.toMatch(/Builder HQ['’](?:ınkini|inkini|yunkini)\b/);
				}

				// Verify every plural sibling present in this locale is emitted in brand/<locale>.json.
				const base = pluralBaseOf(key);
				if (base) {
					for (const suffix of PLURAL_SIBLING_SUFFIXES) {
						const sibling = `${base}${suffix}`;
						if (Object.hasOwn(upstream, sibling)) {
							expect(brand[sibling], `${locale}: missing plural sibling ${sibling}`).toBeDefined();
						}
					}
				}
			}
		}
	});

	it("matches tray-catalog-fork.generated.ts against upstream + fork + brand for every locale and key", () => {
		for (const locale of LOCALES) {
			const merged = {
				...(catalogFor(locale) as Record<string, string>),
				...(JSON.parse(readFileSync(resolve(i18nDir, `fork/brand/${locale}.json`), "utf8")) as Record<string, string>),
			};
			const forkTray = forkTrayCatalogs[locale as keyof typeof forkTrayCatalogs];
			for (const key of new Set([...TRAY_MESSAGE_KEYS, ...Object.keys(forkTray)])) {
				expect(forkTray[key], `${locale}: ${key}`).toBe(merged[key]);
			}
		}
	});

	it("merges upstream -> fork -> brand when active, and keeps upstream English under vitest", async () => {
		expect(enMessages["quitConfirm.title"]).toBe("Quit Orchestrator?");
		const deUpstream = JSON.parse(readFileSync(resolve(i18nDir, "de.json"), "utf8")) as Record<string, string>;
		const loaded = await withForkLocale("de", Promise.resolve({ default: deUpstream }), true);
		expect(loaded.default["quitConfirm.title"]).toBe("Builder HQ beenden?");
		expect(loaded.default["crew.state.idle"]).toBeDefined();
		const loadedOff = await withForkLocale("de", Promise.resolve({ default: deUpstream }), false);
		expect(loadedOff.default["quitConfirm.title"]).toBe("Orchestrator beenden?");
		expect(loadedOff.default["crew.state.idle"]).toBeDefined();
	});
});
