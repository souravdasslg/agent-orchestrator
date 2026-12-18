// Fork addition (Shell). Home start page: live Needs you and Running
// sections, four Start tiles, and the empty First run view.

import type { ProjectSource } from "@aoagents/product-ui";
import { useQueries } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { crewQueryRoot } from "../../hooks/useCrew";
import { useEdgeFadeRef } from "../../hooks/useEdgeFade";
import { usePlans } from "../../hooks/usePlans";
import { useSystemRequirementsGate } from "../../hooks/useSystemRequirementsGate";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { useCrewClient } from "../../lib/crew/crew-client";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { LOCAL_HOST, sessionUiKey } from "../../lib/hosts";
import { takeEarlierLaunchQuitIntroChat, useIntroChat } from "../../lib/intro-chat";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { reportOnboardingStep } from "../../lib/onboarding-telemetry";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { plansEnabled } from "../../lib/plans/plans-flag";
import { isMacPlatform } from "../../lib/platform";
import { usesPreviewWorkspaceData } from "../../lib/preview-mode";
import { useShell } from "../../lib/shell-context";
import { useEnableAutoInjectCI } from "../../lib/shell/auto-inject-ci";
import type { NeedsYouItem } from "../../lib/shell/needs-you";
import { buildRunningList, type RunningItem } from "../../lib/shell/rollups";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import { useUiStore } from "../../stores/ui-store";
import type { CrewMember } from "../../types/crew";
import { STANDALONE_PROJECT_KIND, STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { CreateProjectFlow } from "../CreateProjectFlow";
import { CrewFace, type CrewFaceSize } from "../crew/CrewFace";
import { DaemonStartupLoader } from "../DaemonStartupLoader";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { openAddProjectForFunnel } from "../onboarding/FirstTaskFunnel";
import { IntroChat } from "../onboarding/IntroChat";
import { Button } from "../ui/button";
import { BrandTile } from "./BrandMark";
import {
	homeGreetingKey,
	indexActivePlansByRunningId,
	needsYouActionLabelKey,
	needsYouReasonLabelKey,
	runningPlanProgress,
} from "./home-helpers";
import { ShellIcons } from "./shell-icons";
import "./home-start.css";

const HOME_CLOCK_INTERVAL_MS = 30_000;
const EMPTY_WORKSPACES: WorkspaceSummary[] = [];
const EMPTY_PLANS_MAP = new Map<string, PlanSummary>();

function resolveCrewMembers(
	crewMembersByProject: Readonly<Record<string, readonly CrewMember[]>>,
	projectId: string,
	memberIds: readonly string[] | undefined,
): CrewMember[] {
	const members = crewMembersByProject[projectId];
	if (!members || !memberIds || memberIds.length === 0) return [];
	return memberIds
		.map((id) => members.find((member) => member.id === id))
		.filter((member): member is CrewMember => Boolean(member));
}

function HomeCrewFaces({
	members,
	size,
	max = 3,
}: {
	members: readonly CrewMember[];
	size: CrewFaceSize;
	max?: number;
}) {
	return (
		<span className="bhq-home-faces" aria-hidden="true">
			{members.slice(0, max).map((member) => (
				<span key={member.id} className="bhq-home-face-ring">
					<CrewFace member={member} size={size} />
				</span>
			))}
		</span>
	);
}

function StartTile({
	icon,
	label,
	subtitle,
	highlighted = false,
	testId,
	onClick,
}: {
	icon: ReactNode;
	label: string;
	subtitle?: string;
	highlighted?: boolean;
	testId: string;
	onClick: () => void;
}) {
	return (
		<button type="button" className="bhq-home-tile-btn" data-testid={testId} onClick={onClick}>
			<BridgePanel
				tone={highlighted ? "on" : "default"}
				className="bhq-home-tile-panel"
				faceClassName="bhq-home-tile-face"
			>
				<span aria-hidden="true" className="bhq-home-tile-icon">
					{icon}
				</span>
				<div>
					<div className="truncate">{label}</div>
					{subtitle ? <div className="bhq-home-tile-sub">{subtitle}</div> : null}
				</div>
			</BridgePanel>
		</button>
	);
}

function NeedsYouGlyph({ item, faceMembers }: { item: NeedsYouItem; faceMembers: readonly CrewMember[] }) {
	if (item.group === "crew_plan" && faceMembers.length > 0) {
		return <HomeCrewFaces members={faceMembers} size="sm" max={3} />;
	}
	if (item.group === "crew_plan" || item.group === "input") {
		return (
			<span className="bhq-home-q" aria-hidden="true">
				?
			</span>
		);
	}
	if (item.reasonKey === "ciFailing") {
		return (
			<span className="bhq-home-xh" aria-hidden="true">
				<ShellIcons.X className="size-icon-xs" />
			</span>
		);
	}
	if (item.reasonKey === "mergeConflicts") {
		return (
			<span className="bhq-home-xh" aria-hidden="true">
				<ShellIcons.GitCompare className="size-icon-xs" />
			</span>
		);
	}
	return (
		<span className="bhq-home-rv" aria-hidden="true">
			<ShellIcons.GitPullRequest className="size-icon-xs" />
		</span>
	);
}

export function HomeStart() {
	const introChat = useIntroChat();
	return (
		<div className="bhq-home-root">
			{introChat.open ? (
				<IntroChat />
			) : (
				<>
					<BridgeHorizon />
					<HomeStartContent />
				</>
			)}
		</div>
	);
}

function HomeStartContent() {
	const fadeRef = useEdgeFadeRef<HTMLDivElement>();
	const navigate = useNavigate();
	const { t } = useTranslation();
	const requestNewTask = useUiStore((state) => state.requestNewTask);
	const { cloneProject, createProject, daemonStatus, initializeProjectRepository, workspaceStartupState } = useShell();
	const { blocked: requirementsBlocked } = useSystemRequirementsGate();
	const workspaceQuery = useWorkspaceQuery();
	const crewClient = useCrewClient();
	const enableAutoInject = useEnableAutoInjectCI();
	const sourceNonceRef = useRef(0);
	const [sourceSignal, setSourceSignal] = useState<{ source: ProjectSource; nonce: number } | null>(null);

	const projects = workspaceQuery.data ?? EMPTY_WORKSPACES;
	const regularProjects = useMemo(
		() => projects.filter((p) => p.kind !== STANDALONE_PROJECT_KIND && !p.standaloneAgent),
		[projects],
	);
	const isFirstRun = regularProjects.length === 0;

	const { items: needsYouItems, crewJobsByProject } = useNeedsYouForWorkspaces(projects);

	const crewMemberProjectIds = useMemo(() => {
		if (!crewClient.jobs) return [];
		const needed = new Set<string>();
		for (const item of needsYouItems) {
			if (item.group === "crew_plan") needed.add(item.projectId);
		}
		for (const [projectId, jobs] of Object.entries(crewJobsByProject)) {
			if (jobs.some((job) => !job.archivedAt && job.phase === "running")) {
				needed.add(projectId);
			}
		}
		return regularProjects
			.filter((project) => needed.has(project.id) && crewAvailable(project))
			.map((project) => project.id);
	}, [crewClient.jobs, crewJobsByProject, needsYouItems, regularProjects]);

	const combineCrewMembers = useCallback(
		(results: ReadonlyArray<{ data?: readonly CrewMember[] }>) => {
			const entries: Array<readonly [string, readonly CrewMember[]]> = [];
			crewMemberProjectIds.forEach((id, idx) => {
				const data = results[idx]?.data;
				if (data) entries.push([id, data] as const);
			});
			return entries;
		},
		[crewMemberProjectIds],
	);

	const crewMemberEntries = useQueries({
		queries: crewMemberProjectIds.map((projectId) => ({
			queryKey: [...crewQueryRoot, "members", projectId] as const,
			queryFn: () => crewClient.listMembers(projectId),
		})),
		combine: combineCrewMembers,
	});

	const crewMembersByProject = useMemo(() => {
		const map: Record<string, readonly CrewMember[]> = {};
		for (const [id, members] of crewMemberEntries) map[id] = members;
		return map;
	}, [crewMemberEntries]);

	const runningItems = useMemo(
		() => buildRunningList(projects, crewJobsByProject, crewMembersByProject),
		[projects, crewJobsByProject, crewMembersByProject],
	);

	const showPlans = plansEnabled() && !isFirstRun && runningItems.length > 0;
	const plansQuery = usePlans(undefined, { enabled: showPlans, source: "ao" });
	const activePlansByRunningId = useMemo(
		() => (showPlans && plansQuery.data ? indexActivePlansByRunningId(plansQuery.data) : EMPTY_PLANS_MAP),
		[plansQuery.data, showPlans],
	);

	const sessionsByKey = useMemo(() => {
		const map = new Map<string, WorkspaceSession>();
		for (const workspace of projects) {
			for (const session of workspace.sessions) {
				map.set(sessionUiKey(session.id, session.hostId ?? workspace.hostId), session);
			}
		}
		return map;
	}, [projects]);

	const existingProjectNames = useMemo(() => projects.map((project) => project.name), [projects]);
	const existingProjectPaths = useMemo(() => projects.map((project) => project.path), [projects]);

	useClockNowMs(!isFirstRun, HOME_CLOCK_INTERVAL_MS);
	const now = Date.now();

	const isDaemonReady = usesPreviewWorkspaceData || daemonStatus.state === "ready";
	const daemonHasFailed = Boolean(daemonStatus.code);
	const showStartup =
		!daemonHasFailed &&
		(!isDaemonReady ||
			workspaceStartupState === "loading" ||
			(!workspaceQuery.isSuccess && !workspaceQuery.isError) ||
			requirementsBlocked);

	useEffect(() => {
		if (showStartup || !takeEarlierLaunchQuitIntroChat()) return;
		reportOnboardingStep("intro_chat", "abandoned");
		openAddProjectForFunnel();
	}, [showStartup]);

	if (showStartup) return <DaemonStartupLoader />;

	if (workspaceStartupState === "error" || workspaceQuery.isError) {
		return (
			<div className="bhq-home-viewport items-center">
				<p className="text-center text-xs text-passive">{t("shell.couldNotLoadProjects")}</p>
			</div>
		);
	}

	const requestSource = (source: ProjectSource) => {
		sourceNonceRef.current += 1;
		setSourceSignal({ source, nonce: sourceNonceRef.current });
	};

	const openExistingProject = (path: string) => {
		const project = projects.find((candidate) => candidate.path === path);
		if (project) void navigate(projectNavigateTarget(project.id, project.hostId ?? LOCAL_HOST));
	};

	const openNeedsYouItem = (item: NeedsYouItem) => {
		if (item.group === "plan_gate" && item.planId) {
			void navigate({
				to: "/plans",
				search: { plan: item.planId, step: item.stepId },
			});
			return;
		}
		if (item.jobId && item.reasonKey !== "planWaiting" && item.memberIds?.[0]) {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: item.projectId },
				search: { job: item.jobId, member: item.memberIds[0] },
			});
			return;
		}
		if (item.jobId) {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: item.projectId },
				search: { job: item.jobId },
			});
			return;
		}
		if (item.sessionId) {
			void navigate(sessionNavigateTarget(item.projectId, item.sessionId, item.hostId ?? LOCAL_HOST));
		}
	};

	const handleNeedsYouAction = (item: NeedsYouItem) => {
		if (item.reasonKey === "ciFailing" && item.sessionId) {
			const session = sessionsByKey.get(sessionUiKey(item.sessionId, item.hostId));
			enableAutoInject.enableForSession({
				sessionId: item.sessionId,
				hostId: item.hostId,
				cloud: session?.cloud,
			});
			return;
		}
		openNeedsYouItem(item);
	};

	const openRunningItem = (item: RunningItem) => {
		if (item.kind === "crew_job" && item.jobId) {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: item.projectId },
				search: { job: item.jobId },
			});
			return;
		}
		if (item.sessionId) {
			void navigate(sessionNavigateTarget(item.projectId, item.sessionId, item.hostId ?? LOCAL_HOST));
		}
	};

	const isMac = isMacPlatform();
	const startTiles = (withSubtitles: boolean) => (
		<div className="bhq-home-tiles">
			<StartTile
				icon={<ShellIcons.GitFork className="size-icon-lg" />}
				label={t("createProject.cloneFromGit")}
				subtitle={withSubtitles ? t("shell.home.firstRun.importRepoSub") : undefined}
				highlighted={withSubtitles}
				testId="shell-home-start-clone"
				onClick={() => requestSource("clone")}
			/>
			<StartTile
				icon={<ShellIcons.FolderOpen className="size-icon-lg" />}
				label={t("createProject.openLocal")}
				subtitle={
					withSubtitles
						? t(isMac ? "shell.home.firstRun.openLocalSubMac" : "shell.home.firstRun.openLocalSub")
						: undefined
				}
				testId="shell-home-start-local"
				onClick={() => requestSource("local")}
			/>
			<StartTile
				icon={<ShellIcons.Folders className="size-icon-lg" />}
				label={t("createProject.addWorkspace")}
				subtitle={withSubtitles ? t("shell.home.firstRun.openWorkspaceSub") : undefined}
				testId="shell-home-start-workspace"
				onClick={() => requestSource("workspace")}
			/>
			<StartTile
				icon={<ShellIcons.MessageSquarePlus className="size-icon-lg" />}
				label={t("shell.home.quickSession")}
				subtitle={withSubtitles ? t("shell.home.firstRun.quickSessionSub") : undefined}
				testId="shell-home-start-quick"
				onClick={() => requestNewTask(STANDALONE_WORKSPACE_ID)}
			/>
		</div>
	);

	const readoutText = `${t("shell.project.readoutRunning", { count: runningItems.length })} · ${t("shell.project.readoutNeedsYou", { count: needsYouItems.length })} · ${t("shell.home.readoutProjects", { count: regularProjects.length })}`;

	return (
		<div ref={fadeRef} data-testid="shell-home" className="edge-fade [--edge-fade-end-size:0px] bhq-home-viewport">
			{isFirstRun ? (
				<div className="bhq-home-fr" data-testid="shell-home-first-run">
					<div className="bhq-home-mono-big" aria-hidden="true">
						<span className="bhq-home-mono-ring" />
						<span className="bhq-home-mono-arc" />
						<BrandTile size={56} className="bhq-home-mono-tile" />
					</div>
					<h1 className="bhq-home-fr-title">{t("home.getStarted")}</h1>
					<p className="bhq-home-fr-subtitle">{t("shell.home.firstRunSubtitle")}</p>
					<div className="bhq-home-fr-tiles">{startTiles(true)}</div>
					<div className="bhq-home-fr-hint">
						<ShellIcons.HardDriveDownload className="size-icon-xs" />
						<span>{t("createProject.dropToAdd")}</span>
					</div>
				</div>
			) : (
				<div className="bhq-home-scroll">
					<header className="bhq-home-hd">
						<h1 data-testid="shell-home-greeting">{t(homeGreetingKey(new Date(now)))}</h1>
						<p data-bhq-readout="" data-testid="shell-home-readout">
							{readoutText}
						</p>
					</header>

					{needsYouItems.length > 0 ? (
						<section id="home-needs-you" aria-labelledby="home-needs-you-heading" data-testid="shell-home-needs-you">
							<h2 id="home-needs-you-heading" data-bhq-section-label="" className="bhq-home-section-label">
								<span>{t("shell.home.needsYou")}</span>
								<span className="bhq-home-section-count">{needsYouItems.length}</span>
							</h2>
							<BridgePanel faceClassName="bhq-home-list">
								{needsYouItems.map((item, idx) => {
									const faceMembers = resolveCrewMembers(crewMembersByProject, item.projectId, item.memberIds);
									const actionLabel = t(needsYouActionLabelKey(item));
									const isFixing =
										item.reasonKey === "ciFailing" && item.sessionId
											? enableAutoInject.isPending(item.sessionId, item.hostId)
											: false;
									return (
										<div key={item.id} className="bhq-home-nr" data-needs-you-row={item.id}>
											<button
												type="button"
												className="bhq-home-nr-main"
												onClick={() => openNeedsYouItem(item)}
											>
												<span className="bhq-home-glyph">
													<NeedsYouGlyph item={item} faceMembers={faceMembers} />
												</span>
												<span className="bhq-home-tx">
													<span className="bhq-home-t block truncate">{item.title}</span>
													<span className="bhq-home-sub block truncate">
														{`${item.projectName} · ${t(needsYouReasonLabelKey(item.reasonKey))}`}
													</span>
												</span>
											</button>
											<Button
												type="button"
												variant={idx === 0 ? "primary" : "secondary"}
												size="default"
												disabled={isFixing}
												data-needs-you-action={item.reasonKey}
												onClick={() => handleNeedsYouAction(item)}
											>
												{actionLabel}
											</Button>
										</div>
									);
								})}
							</BridgePanel>
						</section>
					) : null}

					{runningItems.length > 0 ? (
						<section aria-labelledby="home-running-heading" data-testid="shell-home-running">
							<h2 id="home-running-heading" data-bhq-section-label="" className="bhq-home-section-label">
								<span>{t("shell.home.running")}</span>
								<span className="bhq-home-section-count">{runningItems.length}</span>
							</h2>
							<BridgePanel faceClassName="bhq-home-list">
								{runningItems.map((item) => {
									const faceMembers = resolveCrewMembers(crewMembersByProject, item.projectId, item.memberIds);
									const source = item.penMemberName
										? t("shell.home.projectMemberEditing", {
												project: item.projectName,
												member: item.penMemberName,
											})
										: item.projectName;
									const progress = runningPlanProgress(activePlansByRunningId.get(item.id));
									return (
										<button
											key={item.id}
											type="button"
											className="bhq-home-rr"
											data-running-row={item.id}
											onClick={() => openRunningItem(item)}
										>
											<span className="bhq-home-spin" aria-hidden="true" />
											{item.kind === "crew_job" && faceMembers.length > 0 ? (
												<HomeCrewFaces members={faceMembers} size="xs" max={3} />
											) : item.provider ? (
												<AgentAvatar
													provider={item.provider}
													decorative
													className="size-icon-md shrink-0 rounded-xs"
												/>
											) : null}
											<span className="bhq-home-rr-head">
												<span className="bhq-home-t bhq-home-rr-title">{item.title}</span>
												<span className="bhq-home-sub bhq-home-rr-sub truncate">{source}</span>
											</span>
											{progress ? (
												<>
													<span className="bhq-home-steps" aria-hidden="true">
														{progress.segments.map((segment, index) => (
															<i key={index} data-step={segment} />
														))}
													</span>
													<span className="bhq-home-age" data-testid="shell-home-running-steps">
														{t("shell.home.stepProgress", {
															current: progress.current,
															total: progress.total,
														})}
													</span>
												</>
											) : null}
											<span className="bhq-home-age">
												{item.timestamp ? formatTimeTerse(item.timestamp, now) : ""}
											</span>
										</button>
									);
								})}
							</BridgePanel>
						</section>
					) : null}

					<section aria-labelledby="home-start-heading" data-testid="shell-home-start">
						<h2 id="home-start-heading" data-bhq-section-label="" className="bhq-home-section-label">
							<span>{t("shell.home.startSomething")}</span>
						</h2>
						{startTiles(false)}
					</section>
				</div>
			)}

			<CreateProjectFlow
				existingProjectNames={existingProjectNames}
				existingProjectPaths={existingProjectPaths}
				mode="choose"
				onCloneProject={cloneProject}
				onCreateProject={createProject}
				onCreateStandaloneAgent={() => requestNewTask(STANDALONE_WORKSPACE_ID)}
				onInitializeProject={initializeProjectRepository}
				onOpenExistingProject={openExistingProject}
				sourceSignal={sourceSignal}
			/>
		</div>
	);
}
