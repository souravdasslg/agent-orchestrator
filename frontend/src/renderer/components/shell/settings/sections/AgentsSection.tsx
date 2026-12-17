import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAgentReadinessQuery } from "../../../../hooks/useAgentReadinessQuery";
import type { HarnessDiagnosticsRequest } from "../../../../stores/ui-store";
import { HarnessSettingsSection } from "../../../settings/HarnessSettingsSection";
import { countAgentReadiness } from "../use-fork-settings-summaries";

export function AgentsSection({
	focusAgentId,
	hostId,
	startLogin,
	showDiagnostics,
}: {
	focusAgentId?: string;
	hostId?: string;
	startLogin?: boolean;
	showDiagnostics?: HarnessDiagnosticsRequest;
}) {
	const { t } = useTranslation();
	const readiness = useAgentReadinessQuery(true, hostId);
	const counts = useMemo(() => countAgentReadiness(readiness.data?.agents), [readiness.data]);

	return (
		<section aria-labelledby="fork-settings-agents-heading" data-testid="fork-settings-section-agents">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-agents-heading">{t("settings.bhq.nav.agents")}</h1>
					{counts.total > 0 ? (
						<p data-bhq-readout="">
							{t("settings.bhq.agents.readout", {
								ready: counts.ready,
								attention: counts.attention,
								available: counts.available,
							})}
						</p>
					) : null}
				</div>
			</header>

			<div className="bhq-settings-upstream-stack">
				<HarnessSettingsSection
					focusAgentId={focusAgentId}
					hostId={hostId}
					initialView="local"
					showDiagnostics={showDiagnostics}
					startLogin={startLogin}
					titleHidden
				/>
			</div>
		</section>
	);
}
