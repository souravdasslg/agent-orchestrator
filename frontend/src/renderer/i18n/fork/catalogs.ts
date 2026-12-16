import type { AppLocale } from "../locales";
import { shellEnabled } from "../../lib/shell/shell-flag";

type CatalogModule = { default: Record<string, string | string[]> };

const overlays = import.meta.glob<CatalogModule>(["./*.json", "!./en.json", "!./brand-keys.json"]);
const brandOverlays = import.meta.glob<CatalogModule>(["./brand/*.json", "!./brand/en.json"]);

export function brandOverlayActive(): boolean {
	return shellEnabled() && import.meta.env.MODE !== "test" && !import.meta.env.VITEST;
}

export async function withForkLocale(locale: Exclude<AppLocale, "en">, upstream: Promise<CatalogModule>): Promise<CatalogModule> {
	const [base, fork, brand] = await Promise.all([
		upstream,
		overlays[`./${locale}.json`](),
		brandOverlayActive() ? brandOverlays[`./brand/${locale}.json`]() : Promise.resolve({ default: {} }),
	]);
	return { default: { ...base.default, ...fork.default, ...brand.default } };
}
