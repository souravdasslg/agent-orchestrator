// Fork addition (Shell). Bridge Remove project confirmation dialog built on
// ConfirmDialog: says plainly what stops now and what stays on disk.

import { useTranslation } from "react-i18next";
import {
	FileText,
	Folder,
	GitPullRequest,
	PanelLeft,
	Trash2,
} from "@/components/app-icons";
import { isSessionRowWorking } from "../../lib/session-presentation";
import { visibleProjectSessions } from "../../lib/shell/needs-you";
import type { CrewJob } from "../../types/crew";
import { openPRs, type WorkspaceSummary } from "../../types/workspace";
import { ConfirmDialog } from "../ConfirmDialog";
import { BridgePanel } from "../fork/BridgePanel";
import "./states-and-system.css";

export interface ShellRemoveProjectDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	workspace: WorkspaceSummary | undefined;
	crewJobs?: readonly CrewJob[];
	onConfirm: () => void;
}

export function ShellRemoveProjectDialog({
	open,
	onOpenChange,
	workspace,
	crewJobs = [],
	onConfirm,
}: ShellRemoveProjectDialogProps) {
	const { t } = useTranslation();
	if (!workspace) return null;

	const liveSessions = visibleProjectSessions(workspace);
	const runningCount = liveSessions.filter(isSessionRowWorking).length;
	const activeCrewCount = crewJobs.filter((job) => !job.archivedAt && job.phase !== "done" && job.phase !== "cancelled").length;
	const openPRCount = workspace.sessions.reduce((sum, session) => sum + openPRs(session).length, 0);

	const description =
		openPRCount > 0
			? t("shell.removeProject.bodyOpenPRs", { count: openPRCount })
			: t("shell.removeProject.bodyNoPRs");

	return (
		<ConfirmDialog
			open={open}
			onOpenChange={onOpenChange}
			title={t("shell.removeProject.title", { name: workspace.name })}
			description={
				<div className="bhq-rm-head" data-testid="shell-remove-project-header">
					<span className="bhq-rm-badge" aria-hidden="true">
						<Trash2 className="size-icon-lg" />
					</span>
					<p className="min-w-0 flex-1 text-control leading-5 text-muted-foreground">{description}</p>
				</div>
			}
			confirmLabel={t("shell.removeProject.confirm")}
			destructive
			onConfirm={onConfirm}
		>
			<div data-testid="shell-remove-project-summary">
				<div className="bhq-rm-fx">
					<BridgePanel faceClassName="bhq-rm-card-face">
						<div className="bhq-rm-card-title">
							<span data-bhq-lamp="hot" aria-hidden="true" />
							<span>{t("shell.removeProject.stopsNow")}</span>
						</div>
						<div className="bhq-rm-item" data-testid="shell-remove-project-running">
							<span>
								{runningCount > 0
									? t("shell.removeProject.runningSessions", { count: runningCount })
									: t("shell.removeProject.noRunningSessions")}
							</span>
						</div>
						{activeCrewCount > 0 ? (
							<div className="bhq-rm-item" data-testid="shell-remove-project-crews">
								<span>{t("shell.removeProject.crewSessions", { count: activeCrewCount })}</span>
							</div>
						) : null}
						<div className="bhq-rm-item">
							<PanelLeft className="size-icon-xs" aria-hidden="true" />
							<span>{t("shell.removeProject.sidebarPlace")}</span>
						</div>
					</BridgePanel>

					<BridgePanel faceClassName="bhq-rm-card-face">
						<div className="bhq-rm-card-title">
							<span data-bhq-lamp="ok" aria-hidden="true" />
							<span>{t("shell.removeProject.staysOnDisk")}</span>
						</div>
						<div className="bhq-rm-item">
							<Folder className="size-icon-xs" aria-hidden="true" />
							<span>{t("shell.removeProject.allFiles")}</span>
						</div>
						<div className="bhq-rm-item">
							<FileText className="size-icon-xs" aria-hidden="true" />
							<span>{t("shell.removeProject.sessionHistory")}</span>
						</div>
						{openPRCount > 0 ? (
							<div className="bhq-rm-item" data-testid="shell-remove-project-prs">
								<GitPullRequest className="size-icon-xs" aria-hidden="true" />
								<span>{t("shell.removeProject.openPRsStillOpen", { count: openPRCount })}</span>
							</div>
						) : null}
					</BridgePanel>
				</div>

				{workspace.path ? (
					<div className="bhq-rm-path" data-testid="shell-remove-project-path">
						<Folder className="size-icon-xs" aria-hidden="true" />
						<span className="min-w-0 truncate">{workspace.path}</span>
						<span className="bhq-rm-path-note">{`· ${t("shell.removeProject.staysAsIs")}`}</span>
					</div>
				) : null}
			</div>
		</ConfirmDialog>
	);
}
