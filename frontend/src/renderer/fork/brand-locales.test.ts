// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { trayCatalogs as forkTrayCatalogs } from "../../main/tray-catalog-fork.generated";
import { trayCatalogs } from "../../main/tray-catalog.generated";
// @ts-expect-error plain ESM script without declaration file
import { checkClassificationCoverage, LOCALES } from "../../../../scripts/fork/brand-locales.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const i18nDir = resolve(root, "frontend/src/renderer/i18n");

describe("brand locale overlay", () => {
	it("classifies every upstream key that mentions the product name", () => {
		const en = JSON.parse(readFileSync(resolve(i18nDir, "en.json"), "utf8"));
		const brandKeys = JSON.parse(readFileSync(resolve(i18nDir, "fork/brand-keys.json"), "utf8"));
		const { unclassified, invalid } = checkClassificationCoverage(en, brandKeys);
		expect(unclassified).toEqual([]);
		expect(invalid).toEqual([]);
	});

	it("writes Builder HQ overrides for every product key in all 10 locales without stray product names", () => {
		const brandKeys = JSON.parse(readFileSync(resolve(i18nDir, "fork/brand-keys.json"), "utf8"));
		const productKeys = Object.entries(brandKeys)
			.filter(([, entry]: [string, any]) => entry.class === "product")
			.map(([key]) => key);

		for (const locale of LOCALES) {
			const upstream = JSON.parse(readFileSync(resolve(i18nDir, `${locale}.json`), "utf8"));
			const brand = JSON.parse(readFileSync(resolve(i18nDir, `fork/brand/${locale}.json`), "utf8"));
			for (const key of productKeys) {
				expect(brand[key], `${locale}: ${key}`).toBeDefined();
				const text = String(brand[key]);
				if (locale === "en" || /Orchestrator|\bAO\b/.test(String(upstream[key]))) {
					expect(text, `${locale}: ${key}`).toContain("Builder HQ");
				}
				// German/Turkish mixed keys may retain capitalized "Orchestrator" only for the agent role.
				if (!brandKeys[key].manual) {
					expect(text, `${locale}: ${key}`).not.toMatch(/Orchestrator|\bAO\b/);
				}
			}
		}
	});

	it("feeds Builder HQ tray labels into forkTrayCatalogs while keeping upstream trayCatalogs for vitest", () => {
		expect(forkTrayCatalogs.en["tray.show"]).toBe("Show Builder HQ");
		expect(forkTrayCatalogs.en["tray.quit"]).toBe("Quit Builder HQ Completely");
		expect(forkTrayCatalogs.tr["tray.show"]).toBe("Builder HQ'yu gösterin");
		expect(forkTrayCatalogs.ru["tray.show"]).toBe("Показать Builder HQ");
		expect(trayCatalogs.en["tray.show"]).toBe("Show Orchestrator");
	});
});
