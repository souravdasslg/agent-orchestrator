import { useTranslation } from "react-i18next";
import { useSettings } from "../../../../hooks/useSettings";
import { BrowserApprovalsSection } from "../../../settings/BrowserApprovalsSection";
import { BrowserChromeSection } from "../../../settings/BrowserChromeSection";
import { BrowserDownloadsSection } from "../../../settings/BrowserDownloadsSection";
import { BrowserPasswordsSection } from "../../../settings/BrowserPasswordsSection";
import { BrowserProfilesSection } from "../../../settings/BrowserProfilesSection";
import { ComputerUseSection } from "../../../settings/ComputerUseSection";
import { useBrowserProfilesCount } from "../use-fork-settings-summaries";

export function BrowserAndComputerUseSection() {
	const { t } = useTranslation();
	const { settings } = useSettings();
	const profileCount = useBrowserProfilesCount();
	const computerUseLabel = settings?.computerUse
		? t("settings.bhq.browser.computerUseOn")
		: t("settings.bhq.browser.computerUseOff");
	const readout =
		profileCount !== null
			? t("settings.bhq.browser.readout", {
					profiles: t("settings.bhq.summary.profiles", { count: profileCount }).toLowerCase(),
					computerUse: computerUseLabel,
				})
			: computerUseLabel;

	return (
		<section aria-labelledby="fork-settings-browser-heading" data-testid="fork-settings-section-browser">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-browser-heading">{t("settings.bhq.nav.browser")}</h1>
					<p data-bhq-readout="">{readout}</p>
				</div>
			</header>

			<div className="bhq-settings-cols">
				<div className="bhq-settings-upstream-stack">
					<BrowserProfilesSection />
					<BrowserPasswordsSection />
					<BrowserDownloadsSection />
					<BrowserChromeSection />
				</div>
				<div className="bhq-settings-upstream-stack">
					<BrowserApprovalsSection />
					<ComputerUseSection />
				</div>
			</div>
		</section>
	);
}
