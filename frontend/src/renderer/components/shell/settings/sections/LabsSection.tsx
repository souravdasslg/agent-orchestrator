import { useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	ArrowLeft,
	ArrowRight,
	FlaskConical,
	GitPullRequest,
	Globe,
	Laptop,
	LayoutDashboard,
	Plug,
	RotateCcw,
	ScrollText,
	WandSparkles,
} from "@/components/app-icons";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { agentReadinessQueryKey } from "../../../../hooks/useAgentReadinessQuery";
import { useSettings, useUpdateCanvas, useUpdateCommitAttribution } from "../../../../hooks/useSettings";
import {
	githubAuthRequirementQueryOptions,
	systemRequirementsQueryKey,
} from "../../../../hooks/useSystemRequirementsGate";
import { freshMachineSimActive, setFreshMachineSim } from "../../../../lib/fresh-machine-sim";
import { IS_DEV } from "../../../../lib/is-dev";
import { forkHidesAttribution } from "../../../../lib/shell/shell-flags";
import { cn } from "../../../../lib/utils";
import { useUiStore } from "../../../../stores/ui-store";
import { BridgePanel } from "../../../fork/BridgePanel";
import { openChromeAgentsSettings } from "../../../settings/BrowserChromeSection";
import { ConnectorsSection } from "../../../settings/ConnectorsSection";
import { Button } from "../../../ui/button";
import { Switch } from "../../../ui/switch";
import { useForkSettingsStore } from "../fork-settings-store";

const MemoryDiagnostics = lazy(async () => {
	const mod = await import("../../../SessionMemoryPanel");
	return { default: mod.MemoryDiagnostics };
});

export function LabsSection() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const developerMode = useUiStore((s) => s.developerMode);
	const setDeveloperMode = useUiStore((s) => s.setDeveloperMode);
	const diagnostics = useUiStore((s) => s.diagnostics);
	const setDiagnostics = useUiStore((s) => s.setDiagnostics);
	const prView = useUiStore((s) => s.prView);
	const setPRView = useUiStore((s) => s.setPRView);
	const modularSidebar = useUiStore((s) => s.modularSidebar);
	const setModularSidebar = useUiStore((s) => s.setModularSidebar);
	const projectInstructions = useUiStore((s) => s.projectInstructions);
	const setProjectInstructions = useUiStore((s) => s.setProjectInstructions);
	const closeSettings = useUiStore((s) => s.closeSettings);
	const openGlobalSettings = useUiStore((s) => s.openGlobalSettings);
	const requestOnboardingReplay = useUiStore((s) => s.requestOnboardingReplay);

	const labsSubview = useForkSettingsStore((s) => s.labsSubview);
	const openLabsSubview = useForkSettingsStore((s) => s.openLabsSubview);

	const { settings } = useSettings();
	const canvasUpdate = useUpdateCanvas();
	const attributionUpdate = useUpdateCommitAttribution();
	const [freshMachine, setFreshMachine] = useState(freshMachineSimActive);

	const toggleFreshMachine = (next: boolean) => {
		setFreshMachineSim(next);
		setFreshMachine(next);
		for (const queryKey of [
			systemRequirementsQueryKey,
			agentReadinessQueryKey,
			githubAuthRequirementQueryOptions.queryKey,
		]) {
			void queryClient.resetQueries({ queryKey });
		}
	};

	const openChromeInBrowser = () => {
		openChromeAgentsSettings(openGlobalSettings);
	};

	if (labsSubview === "connectors" || labsSubview === "diagnostics") {
		const heading =
			labsSubview === "connectors" ? t("settings.connectors") : t("settings.diagnostics");
		return (
			<section aria-labelledby="fork-settings-labs-subview-heading" data-testid={`fork-settings-labs-${labsSubview}`}>
				<div className="mb-4">
					<Button
						data-testid="labs-subview-back"
						onClick={() => openLabsSubview(null)}
						size="sm"
						type="button"
						variant="quiet"
					>
						<ArrowLeft aria-hidden="true" className="size-icon-sm" />
						{t("settings.bhq.labs.backToLabs")}
					</Button>
				</div>
				<header className="bhq-settings-hd">
					<div>
						<h1 id="fork-settings-labs-subview-heading">{heading}</h1>
					</div>
				</header>
				{labsSubview === "connectors" ? (
					<ConnectorsSection titleHidden />
				) : (
					<Suspense fallback={null}>
						<MemoryDiagnostics />
					</Suspense>
				)}
			</section>
		);
	}

	const showAttribution = Boolean(!forkHidesAttribution() || settings?.commitAttribution);
	const toggleStates = [
		diagnostics,
		...(settings?.canvas !== undefined ? [settings.canvas] : []),
		prView,
		modularSidebar,
		projectInstructions,
		...(showAttribution ? [Boolean(settings?.commitAttribution)] : []),
		...(IS_DEV ? [freshMachine] : []),
	];
	const onCount = toggleStates.filter(Boolean).length;
	const offCount = toggleStates.length - onCount;

	return (
		<section aria-labelledby="fork-settings-labs-heading" data-testid="fork-settings-section-labs">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-labs-heading">{t("settings.bhq.nav.labs")}</h1>
					<p data-bhq-readout="">
						{developerMode
							? t("settings.bhq.labs.readoutOn", { on: onCount, off: offCount })
							: t("settings.bhq.labs.readoutOff")}
					</p>
				</div>
			</header>

			<BridgePanel faceClassName="bhq-settings-pad-face">
				<div className="settings-row-bar flex items-center gap-4">
					<span className="bhq-settings-lab-ico" data-active={developerMode}>
						<FlaskConical aria-hidden="true" className="size-icon-md" />
					</span>
					<div className="bhq-settings-rw-copy">
						<div className="bhq-settings-rw-title">{t("settings.bhq.labs.showExperiments")}</div>
						<div className="bhq-settings-rw-sub">{t("settings.bhq.labs.showExperimentsDesc")}</div>
					</div>
					<Switch
						aria-label={t("settings.bhq.labs.showExperiments")}
						checked={developerMode}
						onCheckedChange={setDeveloperMode}
					/>
				</div>
			</BridgePanel>

			{developerMode ? (
				<>
					<div className="bhq-settings-gh">
						<div data-bhq-section-label="">{t("settings.bhq.labs.groupExperiments")}</div>
						<div className="bhq-settings-gr">
							{t("settings.bhq.summary.onCount", { count: onCount })} · {t("settings.bhq.labs.experimentsNote")}
						</div>
					</div>

					<div className="bhq-settings-labs-grid" data-testid="labs-experiments-grid">
						<BridgePanel faceClassName="bhq-settings-lab-face" tone={diagnostics ? "on" : "default"}>
							<span className="bhq-settings-lab-ico" data-active={diagnostics}>
								<Activity aria-hidden="true" className="size-icon-md" />
							</span>
							<div className="settings-row-bar min-w-0 flex-1">
								<div className="bhq-settings-rw-title">{t("settings.diagnostics")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.diagnosticsToggleHint")}</div>
								{diagnostics ? (
									<div className="mt-2">
										<Button
											data-testid="labs-open-diagnostics"
											onClick={() => openLabsSubview("diagnostics")}
											size="sm"
											type="button"
											variant="secondary"
										>
											{t("settings.bhq.labs.open")}
											<ArrowRight aria-hidden="true" className="size-icon-xs" />
										</Button>
									</div>
								) : null}
							</div>
							<Switch
								aria-label={t("settings.diagnostics")}
								checked={diagnostics}
								onCheckedChange={setDiagnostics}
							/>
						</BridgePanel>

						{settings?.canvas !== undefined ? (
							<BridgePanel faceClassName="bhq-settings-lab-face" tone={settings.canvas ? "on" : "default"}>
								<span className="bhq-settings-lab-ico" data-active={settings.canvas}>
									<WandSparkles aria-hidden="true" className="size-icon-md" />
								</span>
								<div className="settings-row-bar min-w-0 flex-1">
									<div className="bhq-settings-rw-title">{t("settings.canvas")}</div>
									<div
										className={cn("bhq-settings-rw-sub", canvasUpdate.error && "text-error")}
										role={canvasUpdate.error ? "alert" : undefined}
									>
										{canvasUpdate.error ? t("settings.canvasSaveFailed") : t("settings.canvasHint")}
									</div>
								</div>
								<Switch
									aria-label={t("settings.canvas")}
									checked={settings.canvas}
									disabled={canvasUpdate.saving}
									onCheckedChange={canvasUpdate.update}
								/>
							</BridgePanel>
						) : null}

						<BridgePanel faceClassName="bhq-settings-lab-face" tone={prView ? "on" : "default"}>
							<span className="bhq-settings-lab-ico" data-active={prView}>
								<GitPullRequest aria-hidden="true" className="size-icon-md" />
							</span>
							<div className="settings-row-bar min-w-0 flex-1">
								<div className="bhq-settings-rw-title">{t("settings.prView")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.prViewHint")}</div>
							</div>
							<Switch aria-label={t("settings.prView")} checked={prView} onCheckedChange={setPRView} />
						</BridgePanel>

						<BridgePanel faceClassName="bhq-settings-lab-face" tone={modularSidebar ? "on" : "default"}>
							<span className="bhq-settings-lab-ico" data-active={modularSidebar}>
								<LayoutDashboard aria-hidden="true" className="size-icon-md" />
							</span>
							<div className="settings-row-bar min-w-0 flex-1">
								<div className="bhq-settings-rw-title">{t("settings.modularSidebar")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.modularSidebarHint")}</div>
							</div>
							<Switch
								aria-label={t("settings.modularSidebar")}
								checked={modularSidebar}
								onCheckedChange={setModularSidebar}
							/>
						</BridgePanel>

						<BridgePanel faceClassName="bhq-settings-lab-face" tone={projectInstructions ? "on" : "default"}>
							<span className="bhq-settings-lab-ico" data-active={projectInstructions}>
								<ScrollText aria-hidden="true" className="size-icon-md" />
							</span>
							<div className="settings-row-bar min-w-0 flex-1">
								<div className="bhq-settings-rw-title">{t("settings.projectInstructions")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.projectInstructionsHint")}</div>
							</div>
							<Switch
								aria-label={t("settings.projectInstructions")}
								checked={projectInstructions}
								onCheckedChange={setProjectInstructions}
							/>
						</BridgePanel>

						<BridgePanel faceClassName="bhq-settings-lab-face">
							<span className="bhq-settings-lab-ico">
								<Plug aria-hidden="true" className="size-icon-md" />
							</span>
							<div className="settings-row-bar min-w-0 flex-1">
								<div className="bhq-settings-rw-title">{t("settings.connectors")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.bhq.labs.connectorsDesc")}</div>
							</div>
							<Button
								data-testid="labs-open-connectors"
								onClick={() => openLabsSubview("connectors")}
								size="sm"
								type="button"
								variant="secondary"
							>
								{t("settings.bhq.labs.open")}
								<ArrowRight aria-hidden="true" className="size-icon-xs" />
							</Button>
						</BridgePanel>

						<BridgePanel faceClassName="bhq-settings-lab-face">
							<span className="bhq-settings-lab-ico">
								<Globe aria-hidden="true" className="size-icon-md" />
							</span>
							<div className="settings-row-bar min-w-0 flex-1">
								<div className="bhq-settings-rw-title">{t("settings.chromeAgents.label")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.chromeAgents.hint")}</div>
							</div>
							<Button onClick={openChromeInBrowser} size="sm" type="button" variant="secondary">
								{t("settings.bhq.labs.setUp")}
							</Button>
						</BridgePanel>

						{showAttribution ? (
							<BridgePanel faceClassName="bhq-settings-lab-face" tone={settings?.commitAttribution ? "on" : "default"}>
								<span className="bhq-settings-lab-ico" data-active={Boolean(settings?.commitAttribution)}>
									<GitPullRequest aria-hidden="true" className="size-icon-md" />
								</span>
								<div className="settings-row-bar min-w-0 flex-1">
									<div className="bhq-settings-rw-title">{t("settings.commitAttribution")}</div>
									<div
										className={cn("bhq-settings-rw-sub", attributionUpdate.error && "text-error")}
										role={attributionUpdate.error ? "alert" : undefined}
									>
										{attributionUpdate.error
											? t("settings.commitAttributionSaveFailed")
											: t("settings.commitAttributionHint")}
									</div>
								</div>
								<Switch
									aria-label={t("settings.commitAttribution")}
									checked={settings?.commitAttribution ?? false}
									disabled={attributionUpdate.saving || !settings}
									onCheckedChange={attributionUpdate.update}
								/>
							</BridgePanel>
						) : null}

						{IS_DEV ? (
							<BridgePanel faceClassName="bhq-settings-lab-face" tone={freshMachine ? "on" : "default"}>
								<span className="bhq-settings-lab-ico" data-active={freshMachine}>
									<Laptop aria-hidden="true" className="size-icon-md" />
								</span>
								<div className="settings-row-bar min-w-0 flex-1">
									<div className="bhq-settings-rw-title">{t("settings.bhq.labs.freshMachine")}</div>
									<div className="bhq-settings-rw-sub">{t("settings.bhq.labs.freshMachineDesc")}</div>
								</div>
								<Switch
									aria-label={t("settings.bhq.labs.freshMachine")}
									checked={freshMachine}
									onCheckedChange={toggleFreshMachine}
								/>
							</BridgePanel>
						) : null}

						{IS_DEV ? (
							<BridgePanel faceClassName="bhq-settings-lab-face">
								<span className="bhq-settings-lab-ico">
									<RotateCcw aria-hidden="true" className="size-icon-md" />
								</span>
								<div className="settings-row-bar min-w-0 flex-1">
									<div className="bhq-settings-rw-title">{t("settings.replayOnboarding.label")}</div>
									<div className="bhq-settings-rw-sub">{t("settings.replayOnboarding.hint")}</div>
								</div>
								<Button
									onClick={() => {
										closeSettings();
										requestOnboardingReplay();
									}}
									size="sm"
									type="button"
									variant="secondary"
								>
									{t("settings.bhq.labs.open")}
								</Button>
							</BridgePanel>
						) : null}
					</div>
				</>
			) : null}
		</section>
	);
}
