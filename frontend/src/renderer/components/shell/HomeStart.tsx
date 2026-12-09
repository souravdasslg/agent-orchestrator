// Fork addition (Shell). The new Home start page: live Needs you and Running
// sections, Start something 2x2 grid, Recent projects with paths, and First run.
// Fork exception to DESIGN.md: Home has headed operational sections built from
// live data (approved 9 Dec).

import type { ProjectSource } from "@aoagents/product-ui";
import { useQueries } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Cloud, SpinningIcon } from "@/components/app-icons";
import { useCloudGate } from "../../hooks/useCloudGate";
import { useEdgeFadeRef } from "../../hooks/useEdgeFade";
import { projectAvatarKey, useProjectAvatars } from "../../hooks/useProjectAvatars";
import { useSystemRequirementsGate } from "../../hooks/useSystemRequirementsGate";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { aoBridge } from "../../lib/bridge";
import { useCrewClient } from "../../lib/crew/crew-client";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { formatTimeTerse } from "../../lib/format-time";
import { takeEarlierLaunchQuitIntroChat, useIntroChat } from "../../lib/intro-chat";
import { reportOnboardingStep } from "../../lib/onboarding-telemetry";
import { usesPreviewWorkspaceData } from "../../lib/preview-mode";
import { getProjectLastOpenedAt } from "../../lib/project-history";
import { useShell } from "../../lib/shell-context";
import {
	buildNeedsYouList,
	buildRunningList,
	type NeedsYouItem,
	type NeedsYouReasonKey,
	type RunningItem,
} from "../../lib/shell/rollups";
import { cn } from "../../lib/utils";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import { STANDALONE_PROJECT_KIND, STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import { AOMascot } from "../AOMascot";
import { CreateProjectFlow } from "../CreateProjectFlow";
import { CrewFaceStack } from "../crew/CrewFace";
import { DaemonStartupLoader } from "../DaemonStartupLoader";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import { ReengageNudge } from "../nudges/Nudges";
import { openAddProjectForFunnel } from "../onboarding/FirstTaskFunnel";
import { IntroChat } from "../onboarding/IntroChat";
import { dragStyle } from "../PageTopbar";
import { ProjectIcon } from "../ProjectIcon";
import { ShellIcons } from "./shell-icons";
import "./shell.css";

const GITHUB_REPOSITORY_URL = "https://github.com/Untrivial-ai/agent-orchestrator";
const RECENT_PROJECT_LIMIT = 3;

function latestProjectTimestamp(project: WorkspaceSummary): string {
	return (
		[
			getProjectLastOpenedAt(project.id),
			...project.sessions.flatMap((session) => [session.lastUserMessageAt, session.createdAt]),
		]
			.filter((timestamp): timestamp is string => Boolean(timestamp))
			.sort()
			.at(-1) ?? ""
	);
}

function sortProjectsByActivity(projects: WorkspaceSummary[]): WorkspaceSummary[] {
	return projects
		.slice()
		.sort((left, right) => latestProjectTimestamp(right).localeCompare(latestProjectTimestamp(left)));
}

function abbreviatePath(raw: string): string {
	return raw.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

function StartCard({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="shell-card flex h-[50px] w-full items-center gap-3 rounded-[10px] px-4 text-left text-[13.5px] font-medium text-foreground transition-none hover:bg-accent"
		>
			<span aria-hidden="true" className="shrink-0 text-muted-foreground">
				{icon}
			</span>
			<span className="min-w-0 truncate">{label}</span>
		</button>
	);
}

export function HomeStart() {
	const introChat = useIntroChat();
	return (
		<div className="relative flex h-full min-h-0 flex-col">
			{dragStyle ? <div aria-hidden="true" className="absolute inset-x-0 top-0 z-chrome h-toolbar" style={dragStyle} /> : null}
			{introChat.open ? <IntroChat /> : <HomeStartContent />}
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
	const { cloudEnabled } = useCloudGate();
	const workspaceQuery = useWorkspaceQuery();
	const crewClient = useCrewClient();
	const [sourceSignal, setSourceSignal] = useState<{ source: ProjectSource | "cloud"; nonce: number } | null>(null);

	const projects = workspaceQuery.data ?? [];
	const regularProjects = useMemo(
		() => projects.filter((p) => p.kind !== STANDALONE_PROJECT_KIND && !p.standaloneAgent),
		[projects],
	);
	const recentProjects = useMemo(
		() => sortProjectsByActivity(regularProjects).slice(0, RECENT_PROJECT_LIMIT),
		[regularProjects],
	);
	const avatars = useProjectAvatars(regularProjects);

	const crewProjectIds = useMemo(
		() => (crewClient.jobs ? regularProjects.filter(crewAvailable).map((p) => p.id) : []),
		[crewClient.jobs, regularProjects],
	);

	const crewJobsQueries = useQueries({
		queries: crewProjectIds.map((projectId) => ({
			queryKey: ["crew", "jobs", projectId] as const,
			queryFn: () => crewClient.jobs!.listJobs(projectId),
			staleTime: 10_000,
		})),
	});
	const crewMembersQueries = useQueries({
		queries: crewProjectIds.map((projectId) => ({
			queryKey: ["crew", "members", projectId] as const,
			queryFn: () => crewClient.listMembers(projectId),
			staleTime: 30_000,
		})),
	});

	const crewJobsByProject = useMemo(() => {
		const map: Record<string, readonly CrewJob[]> = {};
		crewProjectIds.forEach((id, idx) => {
			const data = crewJobsQueries[idx]?.data;
			if (data) map[id] = data;
		});
		return map;
	}, [crewProjectIds, crewJobsQueries]);

	const crewMembersByProject = useMemo(() => {
		const map: Record<string, readonly CrewMember[]> = {};
		crewProjectIds.forEach((id, idx) => {
			const data = crewMembersQueries[idx]?.data;
			if (data) map[id] = data;
		});
		return map;
	}, [crewProjectIds, crewMembersQueries]);

	const needsYouItems = useMemo(
		() => buildNeedsYouList(projects, crewJobsByProject),
		[projects, crewJobsByProject],
	);
	const runningItems = useMemo(
		() => buildRunningList(projects, crewJobsByProject, crewMembersByProject),
		[projects, crewJobsByProject, crewMembersByProject],
	);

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
			<div className="flex min-h-0 flex-1 items-center justify-center px-6 py-16">
				<p className="text-center text-xs text-passive">{t("shell.couldNotLoadProjects")}</p>
			</div>
		);
	}

	const requestSource = (source: ProjectSource | "cloud") => {
		setSourceSignal({ source, nonce: Date.now() });
	};

	const openProject = (projectId: string) => {
		void navigate({ to: "/projects/$projectId", params: { projectId } });
	};
	const openExistingProject = (path: string) => {
		const project = projects.find((candidate) => candidate.path === path);
		if (project) openProject(project.id);
	};

	const openNeedsYouItem = (item: NeedsYouItem) => {
		if (item.action === "review_plan" && item.jobId) {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: item.projectId },
				search: { job: item.jobId },
			});
			return;
		}
		if (item.sessionId) {
			if (item.projectId === STANDALONE_WORKSPACE_ID) {
				void navigate({ to: "/sessions/$sessionId", params: { sessionId: item.sessionId } });
			} else {
				void navigate({
					to: "/projects/$projectId/sessions/$sessionId",
					params: { projectId: item.projectId, sessionId: item.sessionId },
				});
			}
		} else if (item.jobId) {
			void navigate({
				to: "/projects/$projectId/crew",
				params: { projectId: item.projectId },
				search: { job: item.jobId },
			});
		}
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
			if (item.projectId === STANDALONE_WORKSPACE_ID) {
				void navigate({ to: "/sessions/$sessionId", params: { sessionId: item.sessionId } });
			} else {
				void navigate({
					to: "/projects/$projectId/sessions/$sessionId",
					params: { projectId: item.projectId, sessionId: item.sessionId },
				});
			}
		}
	};

	const reasonText = (key: NeedsYouReasonKey): string => {
		switch (key) {
			case "planWaiting":
				return t("shell.home.reasonPlanWaiting", "Crew plan waiting for your yes");
			case "askedQuestion":
				return t("shell.home.reasonAskedQuestion", "Asked you a question");
			case "ciFailing":
				return t("shell.home.reasonCiFailing", "CI failing");
			case "mergeConflicts":
				return t("shell.home.reasonMergeConflicts", "Merge conflicts");
			case "changesRequested":
				return t("shell.home.reasonChangesRequested", "Changes requested");
			case "needsReview":
				return t("shell.home.reasonNeedsReview", "Ready for your review");
		}
	};

	const startGrid = (
		<div className="mb-[28px] grid grid-cols-2 gap-[10px]">
			<StartCard
				icon={<ShellIcons.FolderGit2 size={16} />}
				label={t("createProject.cloneFromGit", "Import a repo")}
				onClick={() => requestSource("clone")}
			/>
			<StartCard
				icon={<ShellIcons.FolderOpen size={16} />}
				label={t("createProject.openLocal", "Open a local folder")}
				onClick={() => requestSource("local")}
			/>
			<StartCard
				icon={<ShellIcons.Layers2 size={16} />}
				label={t("createProject.addWorkspace", "Open a workspace")}
				onClick={() => requestSource("workspace")}
			/>
			{cloudEnabled ? (
				<StartCard
					icon={<Cloud className="size-4" />}
					label={t("createProject.cloudTitle", "New cloud project")}
					onClick={() => requestSource("cloud")}
				/>
			) : (
				<StartCard
					icon={<ShellIcons.MessageSquarePlus size={16} />}
					label={t("home.newStandaloneAgent", "Start a standalone agent")}
					onClick={() => requestNewTask(STANDALONE_WORKSPACE_ID)}
				/>
			)}
		</div>
	);

	const isFirstRun = regularProjects.length === 0;

	return (
		<div
			ref={fadeRef}
			data-testid="shell-home"
			className="edge-fade [--edge-fade-end-size:0px] relative flex min-h-0 flex-1 justify-center overflow-y-auto px-6"
		>
			{isFirstRun ? (
				<div className="w-full max-w-[560px] pb-16 pt-[220px]" data-testid="shell-home-first-run">
					<div className="mb-[28px] flex flex-col items-center gap-[14px] text-center">
						<AOMascot className="size-[56px]" />
						<h1 className="text-[17px] font-semibold text-foreground">{t("home.getStarted", "Get started")}</h1>
						<p className="text-[13px] font-[450] text-muted-foreground">
							{t("shell.home.firstRunSubtitle", "Add a project and your agents have something to build.")}
						</p>
					</div>
					{startGrid}
					<div className="flex justify-center">
						<button
							type="button"
							onClick={() => void aoBridge.app.openExternal(GITHUB_REPOSITORY_URL)}
							className="inline-flex items-center gap-[5px] border-b border-dashed border-transparent pb-px text-[12px] text-[var(--shell-faint)] hover:border-current hover:text-muted-foreground"
						>
							<ShellIcons.Star size={12} />
							<span>{t("shell.home.starUsGitHub", "Star us on GitHub")}</span>
						</button>
					</div>
				</div>
			) : (
				<div className="w-full max-w-[680px] pb-16 pt-[64px]">
					{needsYouItems.length > 0 ? (
						<section id="home-needs-you" aria-labelledby="home-needs-you-heading" data-testid="shell-home-needs-you">
							<h2 id="home-needs-you-heading" className="mx-0.5 mb-[10px] flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
								<span>{t("shell.home.needsYou", "Needs you")}</span>
								<span className="shell-tabular text-[13px] font-medium text-[var(--shell-faint)]">{needsYouItems.length}</span>
							</h2>
							<div className="shell-card mb-[28px] overflow-hidden rounded-[10px]">
								{needsYouItems.map((item, idx) => {
									const members = crewMembersByProject[item.projectId] ?? [];
									const faceMembers = (item.memberIds ?? [])
										.map((id) => members.find((m) => m.id === id))
										.filter((m): m is CrewMember => Boolean(m));
									const actionLabel =
										item.action === "review_plan"
											? t("shell.home.reviewPlan", "Review plan")
											: item.action === "answer"
												? t("shell.home.answer", "Answer")
												: t("shell.home.open", "Open");
									return (
										<div
											key={item.id}
											className={cn(
												"flex h-[54px] items-center gap-3 pl-[14px] pr-[12px]",
												idx > 0 && "border-t border-border",
											)}
										>
											<span className="grid min-w-[18px] shrink-0 place-items-center">
												{item.group === "crew_plan" && faceMembers.length > 0 ? (
													<CrewFaceStack members={faceMembers} max={2} />
												) : item.group === "input" ? (
													<span className="text-[16px] font-bold leading-none text-[var(--color-status-in-review)]">?</span>
												) : item.group === "attention" ? (
													<ShellIcons.CircleAlert size={16} className="text-[var(--color-status-exited)]" />
												) : (
													<ShellIcons.CircleAlert size={16} className="text-[var(--color-status-in-review)]" />
												)}
											</span>
											<div className="min-w-0 flex-1">
												<div className="truncate text-[13.5px] font-medium text-foreground">{item.title}</div>
												<div className="mt-[4px] truncate text-[12px] font-[450] text-muted-foreground">
													{`${item.projectName} · ${reasonText(item.reasonKey)}`}
												</div>
											</div>
											<span className="shell-tabular w-7 shrink-0 text-right text-[11.5px] text-[var(--shell-faint)]">
												{item.timestamp ? formatTimeTerse(item.timestamp) : ""}
											</span>
											<button
												type="button"
												onClick={() => openNeedsYouItem(item)}
												className={cn(
													"flex h-[28px] shrink-0 items-center rounded-[7px] px-3 text-[12.5px] font-medium transition-none",
													item.action === "review_plan" ? "shell-btn-accent" : "shell-btn-secondary",
												)}
											>
												{actionLabel}
											</button>
										</div>
									);
								})}
							</div>
						</section>
					) : null}

					{runningItems.length > 0 ? (
						<section aria-labelledby="home-running-heading" data-testid="shell-home-running">
							<h2 id="home-running-heading" className="mx-0.5 mb-[10px] flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
								<span>{t("shell.home.running", "Running")}</span>
								<span className="shell-tabular text-[13px] font-medium text-[var(--shell-faint)]">{runningItems.length}</span>
							</h2>
							<div className="shell-card mb-[28px] overflow-hidden rounded-[10px]">
								{runningItems.map((item, idx) => {
									const members = crewMembersByProject[item.projectId] ?? [];
									const faceMembers = (item.memberIds ?? [])
										.map((id) => members.find((m) => m.id === id))
										.filter((m): m is CrewMember => Boolean(m));
									const source = item.penMemberName
										? t("shell.home.projectMemberEditing", {
												project: item.projectName,
												member: item.penMemberName,
												defaultValue: "{{project}} · {{member}} is editing",
											})
										: item.projectName;
									return (
										<button
											key={item.id}
											type="button"
											onClick={() => openRunningItem(item)}
											className={cn(
												"flex h-[42px] w-full items-center gap-3 pl-[14px] pr-[12px] text-left hover:bg-[var(--color-interactive-hover)]",
												idx > 0 && "border-t border-border",
											)}
										>
											<span className="grid w-[18px] shrink-0 place-items-center text-[var(--color-status-working)]">
												<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-[15px] animate-spin motion-reduce:animate-none" />
											</span>
											<span className="min-w-0 flex-1 truncate text-[13.5px]">
												<span className="font-medium text-foreground">{item.title}</span>
												<span className="ml-2 text-[12px] font-[450] text-muted-foreground">{source}</span>
											</span>
											{faceMembers.length > 0 ? <CrewFaceStack members={faceMembers} max={3} /> : null}
											<span className="shell-tabular w-7 shrink-0 text-right text-[11.5px] text-[var(--shell-faint)]">
												{item.timestamp ? formatTimeTerse(item.timestamp) : ""}
											</span>
										</button>
									);
								})}
							</div>
						</section>
					) : null}

					<section aria-labelledby="home-start-heading">
						<h2 id="home-start-heading" className="mx-0.5 mb-[10px] text-[15px] font-semibold text-foreground">
							{t("shell.home.startSomething", "Start something")}
						</h2>
						{startGrid}
					</section>

					<ReengageNudge />

					<section aria-labelledby="home-recent-heading" data-testid="shell-home-recent">
						<div className="mx-0.5 mb-[10px] flex items-baseline gap-2">
							<h2 id="home-recent-heading" className="text-[15px] font-semibold text-foreground">
								{t("shell.home.recentProjects", "Recent projects")}
							</h2>
							<button
								type="button"
								onClick={() => void aoBridge.app.openExternal(GITHUB_REPOSITORY_URL)}
								className="ml-auto inline-flex items-center gap-[5px] border-b border-dashed border-transparent pb-px text-[12px] font-medium text-[var(--shell-faint)] hover:border-current hover:text-muted-foreground"
							>
								<ShellIcons.Star size={12} />
								<span>{t("home.starUs", "Star us")}</span>
							</button>
						</div>
						<div className="flex flex-col gap-0.5">
							{recentProjects.map((project) => {
								const ts = latestProjectTimestamp(project);
								return (
									<button
										key={project.id}
										type="button"
										onClick={() => openProject(project.id)}
										className={cn(
											NAV_ROW_HIGHLIGHT_HOST_CLASS,
											"relative flex h-[36px] w-full items-center gap-3 rounded-[8px] pl-[14px] pr-3 text-left text-[13px] font-medium text-foreground transition-none",
										)}
									>
										<NavRowHighlight className="bg-[var(--shell-card)]" />
										<span className="relative z-[1] flex size-4 shrink-0 items-center justify-center">
											<ProjectIcon
												avatarUrl={avatars.get(projectAvatarKey(project))}
												name={project.name}
												seed={project.path || project.id}
												expanded={false}
												className="size-4"
											/>
										</span>
										<span className="relative z-[1] shrink-0">{project.name}</span>
										<span className="relative z-[1] min-w-0 truncate font-mono text-[11.5px] font-normal text-[var(--shell-faint)]">
											{abbreviatePath(project.path)}
										</span>
										<span className="shell-tabular relative z-[1] ml-auto shrink-0 text-[11.5px] text-[var(--shell-faint)]">
											{ts ? formatTimeTerse(ts) : ""}
										</span>
									</button>
								);
							})}
						</div>
					</section>
				</div>
			)}

			<CreateProjectFlow
				existingProjectNames={projects.map((project) => project.name)}
				existingProjectPaths={projects.map((project) => project.path)}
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
