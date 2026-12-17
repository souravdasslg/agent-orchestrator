// Fork addition (Shell). Bridge starting-up screen shown while the background
// service boots or restores sessions.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "@/components/app-icons";
import { aoBridge } from "../../lib/bridge";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BrandTile } from "./BrandMark";
import "./states-and-system.css";

export interface ShellStartupLoaderProps {
	requirementsReady: boolean;
	requirementsBlocked?: boolean;
	agentsSatisfied: boolean;
}

type StepState = "done" | "active" | "pending";

export function ShellStartupLoader({
	requirementsReady,
	requirementsBlocked = false,
	agentsSatisfied,
}: ShellStartupLoaderProps) {
	const { t } = useTranslation();
	const [version, setVersion] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		void Promise.resolve()
			.then(() => aoBridge.app.getVersion())
			.then((value) => {
				if (active && value && value !== "0.0.0-preview") setVersion(value);
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, []);

	const dataState: StepState = requirementsReady ? "done" : "active";
	const agentsState: StepState = requirementsReady && agentsSatisfied ? "done" : requirementsReady ? "active" : "pending";
	const sessionsState: StepState = requirementsReady && agentsSatisfied ? "active" : "pending";
	const crewsState: StepState = "pending";

	const progressScale = !requirementsReady ? 0.26 : agentsSatisfied ? 0.64 : 0.46;
	const statusMessage = requirementsBlocked
		? t("shell.startup.checkingTools")
		: t("shell.startup.startingService");

	const steps: ReadonlyArray<{ id: string; label: string; state: StepState }> = [
		{ id: "data", label: t("shell.startup.stepData"), state: dataState },
		{ id: "agents", label: t("shell.startup.stepAgents"), state: agentsState },
		{ id: "sessions", label: t("shell.startup.stepSessions"), state: sessionsState },
		{ id: "crews", label: t("shell.startup.stepCrews"), state: crewsState },
	];

	return (
		<div className="bhq-boot-screen" data-testid="shell-startup-loader">
			<BridgeHorizon />
			<div className="bhq-boot-center">
				<div className="bhq-boot-ring-wrap" aria-hidden="true">
					<span className="bhq-boot-ring" />
					<span className="bhq-boot-arc" />
					<BrandTile size={60} className="bhq-boot-mark" />
				</div>
				<div className="bhq-boot-name">{t("shell.brandName")}</div>
				<div className="bhq-boot-prog" aria-hidden="true">
					<span className="bhq-boot-prog-fill" style={{ transform: `scaleX(${progressScale})` }} />
				</div>
				<p className="bhq-boot-say" data-testid="shell-startup-status">
					{statusMessage}
				</p>
				<div className="bhq-boot-steps" data-testid="shell-startup-steps">
					{steps.map((step) => (
						<span key={step.id} className="bhq-boot-step" data-step={step.id} data-step-state={step.state}>
							{step.state === "done" ? (
								<Check className="size-icon-xs" aria-hidden="true" />
							) : step.state === "active" ? (
								<span className="bhq-boot-step-spin" aria-hidden="true" />
							) : null}
							<span>{step.label}</span>
						</span>
					))}
				</div>
			</div>
			{version ? (
				<div className="bhq-boot-ver" data-testid="shell-startup-version">
					{t("shell.startup.version", { version })}
				</div>
			) : null}
		</div>
	);
}
