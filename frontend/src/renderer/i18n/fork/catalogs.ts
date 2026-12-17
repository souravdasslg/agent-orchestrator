import type { AppLocale } from "../locales";
import { shellEnabled } from "../../lib/shell/shell-flag";

type CatalogModule = { default: Record<string, string | string[]> };
type LoaderMap = Record<Exclude<AppLocale, "en">, () => Promise<CatalogModule>>;

const overlays = import.meta.glob<CatalogModule>(["./*.json", "!./en.json", "!./brand-keys.json"]);
const brandOverlays = import.meta.glob<CatalogModule>(["./brand/*.json", "!./brand/en.json"]);

export function brandOverlayActive(
	envShell: string | undefined = import.meta.env.VITE_AO_SHELL,
	isTest: boolean = import.meta.env.MODE === "test" || Boolean(import.meta.env.VITEST),
): boolean {
	return envShell === "1" && shellEnabled() && !isTest;
}

export async function withForkLocale(
	locale: Exclude<AppLocale, "en">,
	upstream: Promise<CatalogModule>,
	active: boolean = brandOverlayActive(),
): Promise<CatalogModule> {
	const [base, fork, brand] = await Promise.all([
		upstream,
		overlays[`./${locale}.json`](),
		active ? brandOverlays[`./brand/${locale}.json`]() : Promise.resolve({ default: {} }),
	]);
	return { default: { ...base.default, ...fork.default, ...brand.default } };
}

export function withForkLoaders(upstreamLoaders: LoaderMap): LoaderMap {
	return Object.fromEntries(
		(Object.entries(upstreamLoaders) as Array<[Exclude<AppLocale, "en">, () => Promise<CatalogModule>]>).map(([locale, load]) => [
			locale,
			() => withForkLocale(locale, load()),
		]),
	) as LoaderMap;
}
