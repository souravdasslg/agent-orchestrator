import { useTranslation } from "react-i18next";

export function NeedsYouPage() {
	const { t } = useTranslation();
	return (
		<main className="flex h-full min-h-0 flex-1 flex-col gap-3 bg-background p-6" data-testid="shell-needs-you">
			<h1 className="text-heading font-semibold text-foreground">{t("shell.needsYou.title")}</h1>
		</main>
	);
}
