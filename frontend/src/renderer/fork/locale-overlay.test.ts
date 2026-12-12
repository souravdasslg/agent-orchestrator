import { describe, expect, it } from "vitest";
import { createLazyAppI18n } from "../i18n/instance";
import { APP_LOCALES } from "../i18n/locales";
import { appCatalogs } from "../i18n/all-messages";
import forkEnglish from "../i18n/fork/en.json";

describe("fork translations", () => {
	it("loads the fork catalog in every supported language", async () => {
		const i18n = createLazyAppI18n();
		for (const locale of APP_LOCALES) {
			await i18n.changeLanguage(locale);
			const catalog = i18n.getResourceBundle(locale, "translation");
			for (const key of Object.keys(forkEnglish)) {
				expect(catalog[key], `${locale}: ${key}`).toBeDefined();
				expect(catalog[key]).toEqual(appCatalogs[locale][key]);
			}
		}
	});
});
