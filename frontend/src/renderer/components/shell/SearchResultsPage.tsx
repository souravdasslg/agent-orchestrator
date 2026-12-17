import { useTranslation } from "react-i18next";

export function SearchResultsPage({ query }: { query?: string }) {
	const { t } = useTranslation();
	return (
		<main
			className="flex h-full min-h-0 flex-1 flex-col gap-3 bg-background p-6"
			data-testid="shell-search"
			data-search-query={query ?? ""}
		>
			<h1 className="text-heading font-semibold text-foreground">{t("shell.search.title")}</h1>
			<p className="text-sm text-muted-foreground">
				{query ? t("shell.search.queryLabel", { query }) : t("shell.search.emptyQuery")}
			</p>
		</main>
	);
}
