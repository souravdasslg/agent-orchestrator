import type { AppLocale } from "../locales";

type CatalogModule = { default: Record<string, string | string[]> };

const overlays = import.meta.glob<CatalogModule>(["./*.json", "!./en.json"]);

export async function withForkLocale(locale: Exclude<AppLocale, "en">, upstream: Promise<CatalogModule>): Promise<CatalogModule> {
	const [base, fork] = await Promise.all([upstream, overlays[`./${locale}.json`]()]);
	return { default: { ...base.default, ...fork.default } };
}
