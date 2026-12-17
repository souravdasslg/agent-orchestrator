// Fork addition (Shell). Bridge stepper, drop hint, and Project Settings agents
// hint for the New project dialog flow.

import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Check, Download } from "@/components/app-icons";
import "./states-and-system.css";

export type CreateProjectWizardStep = 1 | 2 | 3 | 4;

export function ShellCreateProjectStepper({ currentStep }: { currentStep: CreateProjectWizardStep }) {
	const { t } = useTranslation();
	const steps: ReadonlyArray<{ step: CreateProjectWizardStep; label: string }> = [
		{ step: 1, label: t("shell.createProject.stepSource") },
		{ step: 2, label: t("shell.createProject.stepFolder") },
		{ step: 3, label: t("shell.createProject.stepSetup") },
		{ step: 4, label: t("shell.createProject.stepStart") },
	];

	return (
		<div className="bhq-cp-wiz" data-testid="shell-create-project-stepper" data-step={currentStep}>
			{steps.map(({ step, label }, index) => {
				const state = step < currentStep ? "done" : step === currentStep ? "current" : "upcoming";
				return (
					<Fragment key={step}>
						{index > 0 ? (
							<span
								className="bhq-cp-step-line"
								data-done={step <= currentStep ? "true" : "false"}
								aria-hidden="true"
							/>
						) : null}
						<span className="bhq-cp-step" data-state={state} aria-current={state === "current" ? "step" : undefined}>
							<span className="bhq-cp-step-num" aria-hidden="true">
								{state === "done" ? <Check className="size-icon-xs" /> : step}
							</span>
							<span>{label}</span>
						</span>
					</Fragment>
				);
			})}
		</div>
	);
}

export function ShellCreateProjectDropHint() {
	const { t } = useTranslation();
	return (
		<div className="bhq-cp-drop" data-testid="shell-create-project-drop-hint" aria-hidden="true">
			<Download className="size-icon-md" />
			<span>{t("shell.createProject.dropHint")}</span>
		</div>
	);
}

export function ShellCreateProjectAgentsHint() {
	const { t } = useTranslation();
	return (
		<p className="bhq-cp-agents-hint" data-testid="shell-create-project-agents-hint">
			{t("shell.createProject.agentsHint")}
		</p>
	);
}
