// Fork addition (Crew). The per-project Crew management page (/projects/<id>/crew/manage):
// Members, Rules, Files, Memory, and Copy from another project.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy } from "@/components/app-icons";
import { useCrewJobs, useCrewMembers, useCrewMemory, useCrewProfile } from "../../../hooks/useCrew";
import {
	consumeCrewManageTab,
	subscribeCrewManageTab,
	type CrewManageSubTab,
} from "../../../lib/shell/project-settings-nav";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import { BridgeHorizon } from "../../fork/BridgeHorizon";
import { dragStyle } from "../../PageTopbar";
import { ProjectHeader } from "../../shell/ProjectHeader";
import { Button } from "../../ui/button";
import { Pressable } from "../../ui/pressable";
import type { CrewMember, CrewProfile } from "../../../types/crew";
import { CrewFaceStack } from "../CrewFace";
import { CrewContextTab } from "./CrewContextTab";
import { CrewCopyModal } from "./CrewCopyModal";
import { CrewMembersTab } from "./CrewMembersTab";
import { CrewMemoryTab } from "./CrewMemoryTab";
import { CrewRulesTab } from "./CrewRulesTab";
import "./crew-manage.css";

export type CrewManageTabId = CrewManageSubTab;

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const EMPTY_MEMBERS: readonly CrewMember[] = [];
const EMPTY_PROFILE: CrewProfile = { instructions: "", context: [] };

export function CrewManagePage({ projectId, projectName }: { projectId: string; projectName: string }) {
	const { t } = useTranslation();
	const [tab, setTab] = useState<CrewManageTabId>(() => consumeCrewManageTab(projectId) ?? "members");
	const [copyOpen, setCopyOpen] = useState(false);

	useEffect(() => {
		const pending = consumeCrewManageTab(projectId);
		if (pending) setTab(pending);
		return subscribeCrewManageTab(projectId, setTab);
	}, [projectId]);

	const membersQuery = useCrewMembers(projectId);
	const profileQuery = useCrewProfile(projectId);
	const memoryQuery = useCrewMemory(projectId, false);
	const jobsQuery = useCrewJobs(projectId);

	const members = membersQuery.data ?? EMPTY_MEMBERS;
	const profile = profileQuery.data ?? EMPTY_PROFILE;
	const activeNotesCount = memoryQuery.data?.length ?? 0;

	const jobsThisWeek = useMemo(() => {
		const cutoff = Date.now() - SEVEN_DAYS_MS;
		return (jobsQuery.data ?? []).filter((job) => {
			const ms = Date.parse(job.createdAt);
			return Number.isFinite(ms) && ms >= cutoff;
		}).length;
	}, [jobsQuery.data]);

	const inShell = shellEnabled();

	const subtitle =
		jobsThisWeek > 0
			? inShell
				? t("crew.manage.headerSubtitleWithSessions", {
						members: members.length,
						count: jobsThisWeek,
					})
				: t("crew.manage.headerSubtitleWithJobs", {
						members: members.length,
						jobs: jobsThisWeek,
					})
			: t("crew.manage.memberCount", { count: members.length });

	const tabs: Array<{ id: CrewManageTabId; label: string; count?: number }> = [
		{ id: "members", label: t("crew.manage.membersTab"), count: members.length },
		{ id: "rules", label: t("crew.manage.rulesTab") },
		{
			id: "context",
			label: inShell ? t("crew.manage.filesTab") : t("crew.manage.contextTab"),
			count: profile.context.length,
		},
		{ id: "memory", label: t("crew.manage.memoryTab"), count: activeNotesCount },
	];

	return (
		<div className="bhq-crew-page" data-testid="crew-manage-page">
			{inShell ? (
				<ProjectHeader projectId={projectId} activeTab="crew" />
			) : dragStyle ? (
				<div aria-hidden="true" className="sticky top-0 z-chrome h-toolbar shrink-0" style={dragStyle} />
			) : null}
			{inShell ? <BridgeHorizon /> : null}
			<div className="bhq-crew-scroll">
				<div className="bhq-crew-col">
					{!inShell ? (
						<header className="mb-5 flex items-center gap-3.5">
							<CrewFaceStack members={members} max={6} />
							<div className="min-w-0 flex-1">
								<h1 className="truncate text-heading-sm font-semibold leading-tight text-foreground">
									{t("crew.manage.pageTitle", { name: projectName })}
								</h1>
								<p className="mt-1 text-control text-muted-foreground">{subtitle}</p>
							</div>
							<Button type="button" variant="secondary" size="sm" onClick={() => setCopyOpen(true)}>
								<Copy className="size-icon-sm" aria-hidden="true" />
								<span>{t("crew.manage.copyButton")}</span>
							</Button>
						</header>
					) : null}

					<div className="bhq-crew-top">
						<div role="tablist" aria-label={t("crew.manage.tabsAria")} className="bhq-crew-stabs">
							{tabs.map((item) => {
								const active = tab === item.id;
								return (
									<Pressable
										key={item.id}
										role="tab"
										aria-selected={active}
										data-testid={`crew-manage-tab-${item.id}`}
										onClick={() => setTab(item.id)}
										className="bhq-crew-stab"
									>
										<span>{item.label}</span>
										{item.count !== undefined ? (
											<span className="bhq-crew-stab-count">{item.count}</span>
										) : null}
									</Pressable>
								);
							})}
						</div>

						{inShell ? (
							<>
								<span className="bhq-crew-meta" data-testid="crew-manage-meta">
									<CrewFaceStack members={members} max={6} />
									<span>{subtitle}</span>
								</span>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									data-testid="crew-copy-trigger"
									onClick={() => setCopyOpen(true)}
								>
									<Copy className="size-icon-sm" aria-hidden="true" />
									<span>{t("crew.manage.copyButton")}</span>
								</Button>
							</>
						) : null}
					</div>

					{tab === "members" ? <CrewMembersTab projectId={projectId} members={members} /> : null}
					{tab === "rules" || tab === "context" ? (
						profileQuery.isLoading ? (
							<p className="py-6 text-control text-muted-foreground" role="status">
								{t("common.loading", "Loading…")}
							</p>
						) : profileQuery.isError || !profileQuery.data ? (
							<div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
								<span>{t("crew.manage.profileLoadError", "Could not load crew profile. Retry before making changes.")}</span>
								<Button type="button" variant="secondary" size="sm" onClick={() => void profileQuery.refetch()}>
									{t("common.retry", "Retry")}
								</Button>
							</div>
						) : tab === "rules" ? (
							<CrewRulesTab projectId={projectId} projectName={projectName} profile={profileQuery.data} />
						) : (
							<CrewContextTab projectId={projectId} profile={profileQuery.data} />
						)
					) : null}
					{tab === "memory" ? <CrewMemoryTab projectId={projectId} /> : null}
				</div>
			</div>

			<CrewCopyModal
				open={copyOpen}
				projectId={projectId}
				projectName={projectName}
				onOpenChange={setCopyOpen}
			/>
		</div>
	);
}
