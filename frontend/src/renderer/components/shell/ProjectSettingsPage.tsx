// Fork addition (Shell). Project Settings tab at /projects/<id>/settings:
// General, Agents (+ Worker/Lead rules & Crew rules link), Scripts, and
// Environment rendered under ProjectHeader, reusing upstream section bodies.

import { useNavigate, useParams } from "@tanstack/react-router";
import type { i18n as I18nInstance, TFunction } from "i18next";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { ArrowRight, Bot, Check, KeyRound, SlidersHorizontal, Terminal, Users } from "@/components/app-icons";
import { useCrewMembers } from "../../hooks/useCrew";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import type { MessageKey } from "../../i18n";
import { crewEnabled } from "../../lib/crew/crew-flag";
import { crewAvailable } from "../../lib/crew/crew-scope";
import {
	consumeProjectSettingsSection,
	requestCrewManageTab,
	subscribeProjectSettingsSection,
	type ProjectSettingsTabSection,
} from "../../lib/shell/project-settings-nav";
import { projectPageUrl } from "../../lib/team/team-events";
import { useTeamLink } from "../../lib/team/team-link";
import { CrewFaceStack } from "../crew/CrewFace";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { ProjectEnvironmentSettings } from "../ProjectEnvironmentSettings";
import { ProjectInstructionsSettings } from "../ProjectInstructionsSettings";
import { ProjectScriptsSettings } from "../ProjectScriptsSettings";
import { ProjectSettingsForm, type ProjectSettingsSaveState } from "../ProjectSettingsForm";
import { TeamProgramFrame } from "../team/TeamProgramFrame";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { ProjectHeader } from "./ProjectHeader";
import "./project-settings-page.css";

const INITIAL_SAVE_STATE: ProjectSettingsSaveState = { phase: "idle" };

const PROJECT_SETTINGS_LABEL_OVERRIDES: Readonly<Record<string, MessageKey>> = {
	"settings.project.defaultBranch": "shell.projectSettings.label.defaultBranch",
	"settings.project.sessionPrefix": "shell.projectSettings.label.sessionPrefix",
	"settings.project.autoReviewToggle": "shell.projectSettings.label.autoReviewToggle",
	"settings.project.workersRequestReviewToggle": "shell.projectSettings.label.workersRequestReviewToggle",
	"settings.project.enableIssueIntake": "shell.projectSettings.label.enableIssueIntake",
	"settings.models.workerRole": "shell.projectSettings.label.workerRole",
	"settings.models.orchestratorRole": "shell.projectSettings.label.orchestratorRole",
	"settings.project.workerInstructions": "shell.projectSettings.label.workerInstructions",
	"settings.project.workerInstructionsHint": "shell.projectSettings.label.workerInstructionsHint",
	"settings.project.orchestratorInstructions": "shell.projectSettings.label.orchestratorInstructions",
	"settings.project.orchestratorInstructionsHint": "shell.projectSettings.label.orchestratorInstructionsHint",
	"settings.project.environmentHint": "shell.projectSettings.label.environmentHint",
};

function remapKey(key: unknown): unknown {
	if (typeof key === "string" && Object.hasOwn(PROJECT_SETTINGS_LABEL_OVERRIDES, key)) {
		return PROJECT_SETTINGS_LABEL_OVERRIDES[key];
	}
	if (Array.isArray(key)) {
		return key.map((entry) =>
			typeof entry === "string" && Object.hasOwn(PROJECT_SETTINGS_LABEL_OVERRIDES, entry)
				? PROJECT_SETTINGS_LABEL_OVERRIDES[entry]
				: entry,
		);
	}
	return key;
}

function createProjectSettingsI18n(base: I18nInstance): I18nInstance {
	const scoped = Object.create(base) as I18nInstance;
	const baseT = base.t as unknown as (...args: unknown[]) => unknown;
	scoped.t = ((key: unknown, ...rest: unknown[]) => baseT(remapKey(key), ...rest)) as unknown as I18nInstance["t"];
	scoped.getFixedT = ((lng: unknown, ns?: unknown, keyPrefix?: string) => {
		const fixed = (base.getFixedT as unknown as (...args: unknown[]) => TFunction)(lng, ns, keyPrefix);
		if (keyPrefix) return fixed;
		const fixedCall = fixed as unknown as (...args: unknown[]) => unknown;
		return ((key: unknown, ...rest: unknown[]) => fixedCall(remapKey(key), ...rest)) as unknown as TFunction;
	}) as I18nInstance["getFixedT"];
	return scoped;
}

function ProjectSettingsVocabularyProvider({ children }: { children: ReactNode }) {
	const { i18n } = useTranslation();
	const scoped = useMemo(() => createProjectSettingsI18n(i18n), [i18n]);
	return <I18nextProvider i18n={scoped}>{children}</I18nextProvider>;
}

function mergeSaveStates(
	primary: ProjectSettingsSaveState,
	secondary: ProjectSettingsSaveState,
): ProjectSettingsSaveState {
	if (primary.phase === "failed") return primary;
	if (secondary.phase === "failed") return secondary;
	if (primary.phase === "saving" || secondary.phase === "saving") {
		return {
			phase: "saving",
			dirty: Boolean(primary.dirty || secondary.dirty),
			requestPending: Boolean(primary.requestPending || secondary.requestPending),
		};
	}
	if (primary.phase === "pending" || secondary.phase === "pending" || primary.dirty || secondary.dirty) {
		return {
			phase: "pending",
			dirty: Boolean(primary.dirty || secondary.dirty),
			unsaveable: Boolean(primary.unsaveable || secondary.unsaveable),
			requestPending: Boolean(primary.requestPending || secondary.requestPending),
		};
	}
	if (primary.phase === "saved" || secondary.phase === "saved") {
		return { phase: "saved", dirty: false, requestPending: false };
	}
	return INITIAL_SAVE_STATE;
}

const SECTION_DEFS: ReadonlyArray<{
	id: ProjectSettingsTabSection;
	labelKey: MessageKey;
	/** Left out for a page that saves itself, such as a team program's. */
	autosaves?: boolean;
}> = [
	{ id: "general", labelKey: "shell.projectSettings.sectionGeneral", autosaves: true },
	{ id: "agents", labelKey: "shell.projectSettings.sectionAgents", autosaves: true },
	{ id: "scripts", labelKey: "shell.projectSettings.sectionScripts", autosaves: false },
	{ id: "environment", labelKey: "shell.projectSettings.sectionEnvironment", autosaves: true },
	{ id: "team", labelKey: "settings.bhq.nav.team" },
];

function sectionIcon(id: ProjectSettingsTabSection) {
	const cls = "bhq-ps-segg-icon size-icon-sm shrink-0";
	switch (id) {
		case "general":
			return <SlidersHorizontal className={cls} aria-hidden="true" />;
		case "agents":
			return <Bot className={cls} aria-hidden="true" />;
		case "scripts":
			return <Terminal className={cls} aria-hidden="true" />;
		case "environment":
			return <KeyRound className={cls} aria-hidden="true" />;
		case "team":
			return <Users className={cls} aria-hidden="true" />;
	}
}

export function ProjectSettingsPage({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const workspaces = useWorkspaceQuery();
	const workspace = workspaces.data?.find((item) => item.id === projectId);
	const error = workspaces.error;

	const teamLink = useTeamLink((state) => (state.link?.projectPages ? state.link : null));
	const sections = SECTION_DEFS.filter(({ id }) => id !== "team" || teamLink);
	const [picked, setSection] = useState<ProjectSettingsTabSection>(
		() => consumeProjectSettingsSection(projectId) ?? "general",
	);
	const section = picked === "team" && !teamLink ? "general" : picked;
	const [pendingSection, setPendingSection] = useState<ProjectSettingsTabSection | null>(null);
	const [primarySaveState, setPrimarySaveState] = useState<ProjectSettingsSaveState>(INITIAL_SAVE_STATE);
	const [instructionsSaveState, setInstructionsSaveState] = useState<ProjectSettingsSaveState>(INITIAL_SAVE_STATE);
	const bodyRef = useRef<HTMLDivElement>(null);

	const effectiveSaveState =
		section === "agents"
			? mergeSaveStates(primarySaveState, instructionsSaveState)
			: primarySaveState;

	const selectSection = useCallback(
		(next: ProjectSettingsTabSection) => {
			if (next === section) return;
			const submitPrimary = Boolean(primarySaveState.dirty && !primarySaveState.unsaveable);
			const submitInstructions =
				section === "agents" && Boolean(instructionsSaveState.dirty && !instructionsSaveState.unsaveable);
			if (submitPrimary || submitInstructions) {
				let submitted = false;
				if (submitPrimary) {
					const form = bodyRef.current?.querySelector<HTMLFormElement>('[data-ps-form="primary"] form');
					if (form) {
						form.requestSubmit();
						submitted = true;
					}
				}
				if (submitInstructions) {
					const form = bodyRef.current?.querySelector<HTMLFormElement>('[data-ps-form="instructions"] form');
					if (form) {
						form.requestSubmit();
						submitted = true;
					}
				}
				if (submitted) {
					setPendingSection(next);
					return;
				}
			}
			setPendingSection(null);
			setPrimarySaveState(INITIAL_SAVE_STATE);
			setInstructionsSaveState(INITIAL_SAVE_STATE);
			setSection(next);
		},
		[
			instructionsSaveState.dirty,
			instructionsSaveState.unsaveable,
			primarySaveState.dirty,
			primarySaveState.unsaveable,
			section,
		],
	);

	const selectSectionRef = useRef(selectSection);
	selectSectionRef.current = selectSection;

	useEffect(() => {
		const requested = consumeProjectSettingsSection(projectId);
		if (requested) {
			setPendingSection(null);
			setPrimarySaveState(INITIAL_SAVE_STATE);
			setInstructionsSaveState(INITIAL_SAVE_STATE);
			setSection(requested);
		}
		return subscribeProjectSettingsSection(projectId, (next) => selectSectionRef.current(next));
	}, [projectId]);

	useEffect(() => {
		if (!pendingSection) return;
		if (effectiveSaveState.phase === "failed") {
			setPendingSection(null);
			return;
		}
		if (!effectiveSaveState.dirty && !effectiveSaveState.requestPending && effectiveSaveState.phase !== "saving") {
			const next = pendingSection;
			setPendingSection(null);
			setPrimarySaveState(INITIAL_SAVE_STATE);
			setInstructionsSaveState(INITIAL_SAVE_STATE);
			setSection(next);
		}
	}, [effectiveSaveState, pendingSection]);

	const canCrew = crewEnabled() && crewAvailable(workspace);
	const crewMembers = useCrewMembers(projectId, canCrew && section === "agents").data ?? [];
	const currentDef = SECTION_DEFS.find((item) => item.id === section) ?? SECTION_DEFS[0]!;

	const handleOpenCrewRules = () => {
		requestCrewManageTab(projectId, "rules");
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId } });
	};

	const statusText =
		effectiveSaveState.phase === "saving"
			? t("shell.projectSettings.saving")
			: effectiveSaveState.phase === "failed"
				? effectiveSaveState.error || t("shell.projectSettings.saveFailed")
				: effectiveSaveState.phase === "pending" && !effectiveSaveState.unsaveable
					? t("shell.projectSettings.unsaved")
					: currentDef.autosaves
						? t("shell.projectSettings.autosaves")
						: t("shell.projectSettings.saved");

	return (
		<div
			className="bhq-ps-page"
			data-testid="shell-project-settings"
			data-project-id={projectId}
			data-project-settings-section={section}
		>
			<ProjectHeader projectId={projectId} activeTab="settings" />
			<BridgeHorizon />
			<main className="bhq-ps-scroll">
				<div className="bhq-ps-wrap">
					{workspace ? (
						<>
							<div className="bhq-ps-bar">
								<div
									role="tablist"
									aria-label={t("shell.projectSettings.sectionsAria")}
									className="bhq-ps-segg"
									data-testid="project-settings-sections"
								>
									{sections.map((item) => (
										<Pressable
											key={item.id}
											role="tab"
											aria-selected={section === item.id}
											data-testid={`project-settings-section-${item.id}`}
											onClick={() => selectSection(item.id)}
											className="bhq-ps-segg-btn"
										>
											{sectionIcon(item.id)}
											<span>{t(item.labelKey)}</span>
										</Pressable>
									))}
								</div>

								{currentDef.autosaves === undefined ? null : (
									<span
										className="bhq-ps-status"
										data-phase={effectiveSaveState.phase}
										data-testid="project-settings-save-status"
										role={effectiveSaveState.phase === "failed" ? "alert" : "status"}
									>
										{effectiveSaveState.phase === "saved" || effectiveSaveState.phase === "idle" ? (
											<Check className="bhq-ps-status-check size-icon-xs" aria-hidden="true" />
										) : null}
										<span>{statusText}</span>
									</span>
								)}
							</div>

							<div
								ref={bodyRef}
								className="bhq-ps-body"
								data-project-settings-section={section}
								data-testid="project-settings-body"
							>
								<ProjectSettingsVocabularyProvider>
									{section === "general" ? (
										<div data-ps-form="primary">
											<ProjectSettingsForm
												projectId={projectId}
												section="general"
												onSaveState={setPrimarySaveState}
											/>
										</div>
									) : null}

									{section === "agents" ? (
										<>
											<div data-ps-form="primary">
												<ProjectSettingsForm
													projectId={projectId}
													section="agents"
													onSaveState={setPrimarySaveState}
												/>
											</div>
											<div className="bhq-ps-rules-block" data-testid="project-settings-rules-block">
												<div className="bhq-ps-rules-header">
													<div>
														<div data-bhq-section-label="">
															{t("shell.projectSettings.rulesHeading")}
														</div>
														<p className="bhq-ps-rules-sub">
															{t("shell.projectSettings.rulesSubtitle")}
														</p>
													</div>
													{canCrew ? (
														<Button
															type="button"
															variant="quiet"
															size="sm"
															data-testid="project-settings-crew-rules-link"
															onClick={handleOpenCrewRules}
														>
															{crewMembers.length > 0 ? (
																<CrewFaceStack members={crewMembers} max={3} />
															) : null}
															<span>{t("shell.projectSettings.crewRulesLink")}</span>
															<ArrowRight className="size-icon-xs" aria-hidden="true" />
														</Button>
													) : null}
												</div>
												<div className="bhq-ps-rules-body" data-ps-form="instructions">
													<ProjectInstructionsSettings
														projectId={projectId}
														onSaveState={setInstructionsSaveState}
													/>
												</div>
											</div>
										</>
									) : null}

									{section === "scripts" ? (
										<div data-ps-form="primary">
											<ProjectScriptsSettings
												projectId={projectId}
												onSaveState={setPrimarySaveState}
											/>
										</div>
									) : null}

									{section === "environment" ? (
										<div data-ps-form="primary">
											<ProjectEnvironmentSettings
												projectId={projectId}
												onSaveState={setPrimarySaveState}
											/>
										</div>
									) : null}

									{section === "team" && teamLink ? (
										<TeamProgramFrame link={teamLink} urlOf={({ projectSettings }) => projectSettings && projectPageUrl(projectSettings, projectId)} />
									) : null}
								</ProjectSettingsVocabularyProvider>
							</div>
						</>
					) : (
						<BridgePanel faceClassName="bhq-ps-empty-panel">
							<p className="text-sm text-muted-foreground" role={error ? "alert" : "status"}>
								{error instanceof Error
									? error.message
									: workspaces.isLoading
										? t("shell.projectSettings.loading")
										: t("shell.projectSettings.notFound")}
							</p>
						</BridgePanel>
					)}
				</div>
			</main>
		</div>
	);
}

export function ProjectSettingsRoutePage() {
	const { projectId } = useParams({ from: "/_shell/projects/$projectId_/settings" });
	return <ProjectSettingsPage projectId={projectId} />;
}
