import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "@/components/app-icons";
import { lazy, Suspense, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useUpdateStatus } from "../../../../hooks/useUpdateStatus";
import { aoBridge } from "../../../../lib/bridge";
import { cn } from "../../../../lib/utils";
import { useAnalyticsOptOutStore } from "../../../../stores/analytics-opt-out-store";
import { useTelemetryPolicyStore } from "../../../../stores/telemetry-policy-store";
import { BridgePanel } from "../../../fork/BridgePanel";
import { ReportProblemContent } from "../../../settings/ReportProblemContent";
import { updateSettingsQueryKey } from "../../../settings/UpdatesSection";
import { Button } from "../../../ui/button";
import { Switch } from "../../../ui/switch";
import { BrandTile } from "../../BrandMark";
import { useAppVersion } from "../use-fork-settings-summaries";

const UpdatesSection = lazy(async () => {
	const mod = await import("../../../settings/UpdatesSection");
	return { default: mod.UpdatesSection };
});

const APACHE_LICENSE_URL = "https://www.apache.org/licenses/LICENSE-2.0";

export function UpdatesAndAboutSection() {
	const { t } = useTranslation();
	const appVersion = useAppVersion();
	const updateSettings = useQuery({
		queryKey: updateSettingsQueryKey,
		queryFn: () => aoBridge.updateSettings.get(),
		staleTime: 30_000,
	});
	const updateStatus = useUpdateStatus();

	const policyView = useTelemetryPolicyStore((s) => s.view);
	const policySaving = useTelemetryPolicyStore((s) => s.saving);
	const policySaveError = useTelemetryPolicyStore((s) => s.saveError);
	const setTelemetryEnabled = useTelemetryPolicyStore((s) => s.setEnabled);

	const analyticsOptedOut = useAnalyticsOptOutStore((s) => s.optedOut);
	const analyticsLoaded = useAnalyticsOptOutStore((s) => s.loaded);
	const analyticsSaving = useAnalyticsOptOutStore((s) => s.saving);
	const analyticsLoadError = useAnalyticsOptOutStore((s) => s.loadError);
	const analyticsSaveError = useAnalyticsOptOutStore((s) => s.saveError);
	const loadAnalytics = useAnalyticsOptOutStore((s) => s.load);
	const setAnalyticsOptedOut = useAnalyticsOptOutStore((s) => s.setOptedOut);

	useEffect(() => {
		void loadAnalytics();
	}, [loadAnalytics]);

	const errorChecked = policyView?.eventsEnabled ?? false;
	const blockedEnable = !errorChecked && (policyView?.environmentVeto || !policyView?.durabilitySupported);
	const errorStatus = policySaveError
		? "failed"
		: !policyView
			? null
			: !policyView.durabilitySupported
				? "unsupported"
				: policyView.state === "cleanup_failed"
					? "failed"
					: policyView.state === "cleanup_pending"
						? "pending"
						: policyView.reason === "environment_veto"
							? "veto"
							: policyView.reason === "release_blocked"
								? "releaseBlocked"
								: null;

	const channelLabel =
		updateSettings.data?.channel === "nightly"
			? t("settings.updates.channel.nightlyShort").toLowerCase()
			: t("settings.updates.channel.stable").toLowerCase();
	const statusWord =
		updateStatus.state === "available" || updateStatus.state === "downloaded"
			? t("settings.bhq.summary.updateReady").toLowerCase()
			: updateStatus.state === "checking"
				? t("settings.bhq.summary.checking").toLowerCase()
				: t("settings.bhq.summary.upToDate").toLowerCase();
	const readout = [appVersion, channelLabel, statusWord].filter(Boolean).join(" · ");

	return (
		<section aria-labelledby="fork-settings-about-heading" data-testid="fork-settings-section-about">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-about-heading">{t("settings.bhq.nav.about")}</h1>
					<p data-bhq-readout="">{readout}</p>
				</div>
			</header>

			<div className="bhq-settings-panel-stack">
				<BridgePanel faceClassName="bhq-settings-hero-face">
					<BrandTile size={40} />
					<div className="min-w-0 flex-1">
						<div className="text-heading-sm font-light text-foreground">
							{t("shell.brandName", "Builder HQ")}
						</div>
						<p className="mt-1 font-mono text-caption text-muted-foreground">{readout}</p>
					</div>
				</BridgePanel>

				<div className="bhq-settings-upstream-stack">
					<Suspense fallback={null}>
						<UpdatesSection titleHidden />
					</Suspense>
				</div>

				<div className="bhq-settings-cols">
					<div>
						<div className="bhq-settings-gh">
							<div data-bhq-section-label="">{t("settings.bhq.about.groupPrivacy")}</div>
							<div className="bhq-settings-gr">
								{errorChecked ? t("settings.bhq.about.errorsShared") : t("settings.bhq.about.errorsOff")} ·{" "}
								{!analyticsOptedOut ? t("settings.bhq.about.analyticsOn") : t("settings.bhq.about.analyticsOff")}
							</div>
						</div>
						<BridgePanel faceClassName="bhq-settings-list-face">
							<div className="settings-row-bar bhq-settings-rw">
								<div className="bhq-settings-rw-copy">
									<div className="bhq-settings-rw-title">{t("settings.bhq.about.shareErrorReports")}</div>
									<div
										className={cn("bhq-settings-rw-sub", errorStatus === "failed" && "text-error")}
										role={errorStatus === "failed" ? "alert" : undefined}
									>
										{t(
											errorStatus
												? (`settings.telemetryEvents.${errorStatus}` as "settings.telemetryEvents.failed")
												: "settings.telemetryEvents.description",
										)}
									</div>
								</div>
								<div className="bhq-settings-rw-ctl">
									<Switch
										aria-label={t("settings.bhq.about.shareErrorReports")}
										checked={errorChecked}
										disabled={policySaving || !policyView || blockedEnable}
										onCheckedChange={(enabled) => {
											void setTelemetryEnabled(enabled);
										}}
									/>
								</div>
							</div>

							<div className="settings-row-bar bhq-settings-rw">
								<div className="bhq-settings-rw-copy">
									<div className="bhq-settings-rw-title">{t("settings.analytics.label")}</div>
									<div
										className={cn("bhq-settings-rw-sub", (analyticsLoadError || analyticsSaveError) && "text-error")}
										role={analyticsLoadError || analyticsSaveError ? "alert" : undefined}
									>
										{t(
											analyticsLoadError
												? "settings.analytics.loadFailed"
												: analyticsSaveError
													? "settings.analytics.saveFailed"
													: "settings.analytics.description",
										)}
									</div>
								</div>
								<div className="bhq-settings-rw-ctl">
									<Switch
										aria-label={t("settings.analytics.label")}
										checked={!analyticsOptedOut}
										disabled={analyticsSaving || !analyticsLoaded}
										onCheckedChange={(share) => {
											void setAnalyticsOptedOut(!share);
										}}
									/>
								</div>
							</div>
						</BridgePanel>
					</div>

					<div>
						<div className="bhq-settings-gh">
							<div data-bhq-section-label="">{t("settings.bhq.about.groupHelp")}</div>
						</div>
						<BridgePanel faceClassName="bhq-settings-pad-face">
							<div className="settings-content-row">
								<ReportProblemContent active />
							</div>
						</BridgePanel>

						<div className="bhq-settings-gh">
							<div data-bhq-section-label="">{t("settings.bhq.about.groupCredits")}</div>
							<div className="bhq-settings-gr">{"Apache-2.0"}</div>
						</div>
						<BridgePanel data-testid="settings-about-credits" faceClassName="bhq-settings-list-face">
							<div className="settings-row-bar bhq-settings-rw">
								<div className="bhq-settings-rw-copy">
									<div className="bhq-settings-rw-title">{t("settings.bhq.about.openSource")}</div>
									<div className="bhq-settings-rw-sub">{t("settings.bhq.about.creditsText")}</div>
								</div>
								<div className="bhq-settings-rw-ctl">
									<Button
										onClick={() => {
											void aoBridge.app.openExternal(APACHE_LICENSE_URL);
										}}
										size="sm"
										type="button"
										variant="quiet"
									>
										{t("settings.bhq.about.licence")}
										<ExternalLink aria-hidden="true" className="size-icon-xs" />
									</Button>
								</div>
							</div>
						</BridgePanel>
					</div>
				</div>
			</div>
		</section>
	);
}
