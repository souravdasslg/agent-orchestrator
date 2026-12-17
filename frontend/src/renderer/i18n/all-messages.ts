// Every locale catalog, eagerly. For tests and build tooling only: importing
// this from runtime code puts every catalog back on the startup path.
import zhCN from "./zh-CN.json";
import ja from "./ja.json";
import ko from "./ko.json";
import es from "./es.json";
import fr from "./fr.json";
import de from "./de.json";
import ptBR from "./pt-BR.json";
import ru from "./ru.json";
import tr from "./tr.json";
import type { i18n } from "i18next";
import type { AppLocale } from "./locales";
import { DEFAULT_LOCALE } from "./locales";
import { createAppI18n, type TranslationCatalogs } from "./instance";
import { enMessages, type MessageCatalog } from "./messages";
const forkCatalogs = import.meta.glob<Record<string, string | string[]>>(["./fork/*.json", "!./fork/en.json", "!./fork/brand-keys.json"], { eager: true, import: "default" });

export { enMessages };
export const zhCNMessages = { ...zhCN, ...forkCatalogs["./fork/zh-CN.json"] };
export const jaMessages = { ...ja, ...forkCatalogs["./fork/ja.json"] };
export const koMessages = { ...ko, ...forkCatalogs["./fork/ko.json"] };
export const esMessages = { ...es, ...forkCatalogs["./fork/es.json"] };
export const frMessages = { ...fr, ...forkCatalogs["./fork/fr.json"] };
export const deMessages = { ...de, ...forkCatalogs["./fork/de.json"] };
export const ptBRMessages = { ...ptBR, ...forkCatalogs["./fork/pt-BR.json"] };
export const ruMessages = { ...ru, ...forkCatalogs["./fork/ru.json"] };
export const trMessages = { ...tr, ...forkCatalogs["./fork/tr.json"] };

export const appCatalogs: TranslationCatalogs = {
	en: enMessages,
	"zh-CN": zhCNMessages,
	ja: jaMessages,
	ko: koMessages,
	es: esMessages,
	fr: frMessages,
	de: deMessages,
	"pt-BR": ptBRMessages,
	ru: ruMessages,
	tr: trMessages,
};

export function catalogFor(locale: AppLocale): MessageCatalog {
	return (appCatalogs[locale] ?? appCatalogs.en) as unknown as MessageCatalog;
}

/** A synchronously initialized instance with every catalog loaded. */
export function createFullAppI18n(locale: AppLocale = DEFAULT_LOCALE, catalogs: TranslationCatalogs = appCatalogs): i18n {
	return createAppI18n(locale, catalogs);
}
