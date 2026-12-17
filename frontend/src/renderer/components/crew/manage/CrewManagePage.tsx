// Fork addition (Crew). The per-project Crew management page (/projects/<id>/crew/manage):
// Members, Rules, Context, Memory, and Copy from another project.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewJobs, useCrewMembers, useCrewMemory, useCrewProfile } from "../../../hooks/useCrew";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import { cn } from "../../../lib/utils";
import { dragStyle } from "../../PageTopbar";
import { ProjectHeader } from "../../shell/ProjectHeader";
import { ShellIcons } from "../../shell/shell-icons";
import "../../shell/shell.css";
import { CrewFaceStack } from "../CrewFace";
import { CrewContextTab } from "./CrewContextTab";
import { CrewCopyModal } from "./CrewCopyModal";
import { CrewMembersTab } from "./CrewMembersTab";
import { CrewMemoryTab } from "./CrewMemoryTab";
import { CrewRulesTab } from "./CrewRulesTab";

export type CrewManageTabId = "members" | "rules" | "context" | "memory";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function CrewManagePage({ projectId, projectName }: { projectId: string; projectName: string }) {
	const { t } = useTranslation();
	const [tab, setTab] = useState<CrewManageTabId>("members");
	const [copyOpen, setCopyOpen] = useState(false);

	const membersQuery = useCrewMembers(projectId);
	const profileQuery = useCrewProfile(projectId);
	const memoryQuery = useCrewMemory(projectId, false);
	const jobsQuery = useCrewJobs(projectId);

	const members = membersQuery.data ?? [];
	const profile = profileQuery.data ?? { instructions: "", context: [] };
	const activeNotesCount = memoryQuery.data?.length ?? 0;

	const jobsThisWeek = useMemo(() => {
		const cutoff = Date.now() - SEVEN_DAYS_MS;
		return (jobsQuery.data ?? []).filter((job) => {
			const ms = Date.parse(job.createdAt);
			return Number.isFinite(ms) && ms >= cutoff;
		}).length;
	}, [jobsQuery.data]);

	const subtitle =
		jobsThisWeek > 0
			? t("crew.manage.headerSubtitleWithJobs", {
					members: members.length,
					jobs: jobsThisWeek,
					defaultValue: "{{members}} members · on {{jobs}} jobs this week",
				})
			: t("crew.manage.memberCount", { count: members.length, defaultValue: "{{count}} members" });

	const tabs: Array<{ id: CrewManageTabId; label: string; count?: number }> = [
		{ id: "members", label: t("crew.manage.membersTab", "Members"), count: members.length },
		{ id: "rules", label: t("crew.manage.rulesTab", "Rules") },
		{ id: "context", label: t("crew.manage.contextTab", "Context"), count: profile.context.length },
		{ id: "memory", label: t("crew.manage.memoryTab", "Memory"), count: activeNotesCount },
	];

	const inShell = shellEnabled();

	return (
		<div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-background" data-testid="crew-manage-page">
			{inShell ? (
				<ProjectHeader projectId={projectId} activeTab="crew" />
			) : dragStyle ? (
				<div aria-hidden="true" className="sticky top-0 z-chrome h-toolbar shrink-0" style={dragStyle} />
			) : null}
			<div className="min-h-0 flex-1 overflow-y-auto">
			<div className="mx-auto w-full max-w-[760px] px-4 pb-16 pt-[40px]">
				<header className="flex items-center gap-[14px]">
					<CrewFaceStack members={members} max={6} />
					<div className="min-w-0 flex-1">
						{inShell ? (
							<h2 className="truncate text-heading-sm font-semibold leading-tight tracking-[-0.2px] text-foreground">
								{t("crew.manage.pageTitle", { name: projectName, defaultValue: "{{name}} crew" })}
							</h2>
						) : (
							<h1 className="truncate text-heading-sm font-semibold leading-tight tracking-[-0.2px] text-foreground">
								{t("crew.manage.pageTitle", { name: projectName, defaultValue: "{{name}} crew" })}
							</h1>
						)}
						<p className="mt-1 text-control font-[450] text-muted-foreground">{subtitle}</p>
					</div>
					<button
						type="button"
						onClick={() => setCopyOpen(true)}
						className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md px-[11px] text-control font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
					>
						<ShellIcons.Copy size={13} />
						<span>{t("crew.manage.copyButton", "Copy from another project")}</span>
					</button>
				</header>

				<div role="tablist" aria-label={t("crew.manage.tabsAria", "Crew sections")} className="mt-[22px] flex gap-[22px] border-b border-border">
					{tabs.map((item) => {
						const active = tab === item.id;
						return (
							<button
								key={item.id}
								type="button"
								role="tab"
								aria-selected={active}
								data-testid={`crew-manage-tab-${item.id}`}
								onClick={() => setTab(item.id)}
								className={cn(
									"-mb-px flex h-[34px] items-center gap-1.5 border-b-2 text-control transition-none",
									active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
								)}
							>
								<span>{item.label}</span>
								{item.count !== undefined ? (
									<span className="shell-tabular text-xs text-[var(--shell-faint)]">{item.count}</span>
								) : null}
							</button>
						);
					})}
				</div>

				{tab === "members" ? <CrewMembersTab projectId={projectId} members={members} /> : null}
				{tab === "rules" ? <CrewRulesTab projectId={projectId} profile={profile} /> : null}
				{tab === "context" ? <CrewContextTab projectId={projectId} profile={profile} /> : null}
				{tab === "memory" ? <CrewMemoryTab projectId={projectId} /> : null}
			</div>
			</div>

			{copyOpen ? (
				<CrewCopyModal projectId={projectId} projectName={projectName} onClose={() => setCopyOpen(false)} />
			) : null}
		</div>
	);
}
