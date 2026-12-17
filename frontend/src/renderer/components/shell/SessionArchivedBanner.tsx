// Fork addition (Shell).

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Archive, ArrowLeft, Lock, RotateCcw, Trash2 } from "@/components/app-icons";
import { conversationQueryKey, refreshRemoteConversation } from "../../hooks/useConversation";
import { useRestoreSession } from "../../hooks/useRestoreSession";
import { workspaceQueryKeyForHost } from "../../hooks/useWorkspaceQuery";
import { formatTimeCompact } from "../../lib/format-time";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { parseTimestampMs } from "../../lib/shell/needs-you";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { isArchivedSession } from "../../lib/standalone-archive";
import { cn } from "../../lib/utils";
import { useSessionContentExpired } from "../../stores/content-expired-sessions-store";
import type { PullRequestFacts, WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { RestoreUnavailableDialog } from "../RestoreUnavailableDialog";
import { useSessionRestoreInFlight } from "../SessionRestoreComposerRow";
import { DeleteArchivedSessionDialog } from "../SessionsBoardAdapters";
import { Button } from "../ui/button";
import { isQuickSessionWorkspace } from "./SessionCrumb";

export function findMergedSessionPR(session: WorkspaceSession): PullRequestFacts | undefined {
	const merged = (session.prs ?? []).filter((pr) => pr.state === "merged");
	if (merged.length === 0) return undefined;
	return merged.reduce((latest, candidate) => {
		const candidateTime = parseTimestampMs(candidate.updatedAt);
		if (candidateTime === 0) return latest;
		const latestTime = parseTimestampMs(latest.updatedAt);
		return latestTime === 0 || candidateTime >= latestTime ? candidate : latest;
	});
}

export interface SessionArchivedBannerProps {
	session: WorkspaceSession;
	workspace?: WorkspaceSummary;
	hostId?: string;
}

export function SessionArchivedBanner(props: SessionArchivedBannerProps) {
	if (!isArchivedSession(props.session)) return null;
	return <SessionArchivedBannerContent {...props} />;
}

function SessionArchivedBannerContent({ session, workspace, hostId }: SessionArchivedBannerProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const restoreSessionById = useRestoreSession();
	const [restoreError, setRestoreError] = useState<string | undefined>();
	const [restoreUnavailable, setRestoreUnavailable] = useState(false);
	const [deleteOpen, setDeleteOpen] = useState(false);

	const contentExpired = useSessionContentExpired(session.cloud ? session.id : undefined);
	const sessionHostId = session.hostId ?? hostId;
	const isRestoring = useSessionRestoreInFlight(session, hostId);
	const mutationKey = ["resume-agent", sessionHostId ?? "local", session.id] as const;

	const restore = useMutation({
		mutationKey,
		mutationFn: async () => {
			setRestoreError(undefined);
			const result = await restoreSessionById(session.id, sessionHostId);
			const alreadyLive = result.status === "error" && result.code === "SESSION_NOT_RESTORABLE";
			if (result.status === "success" || alreadyLive) {
				if (alreadyLive) {
					await queryClient.invalidateQueries({ queryKey: workspaceQueryKeyForHost(sessionHostId) }).catch(() => {});
				}
				if (!session.cloud) {
					if (sessionHostId) await refreshRemoteConversation(queryClient, session.id, sessionHostId).catch(() => {});
					else await queryClient.invalidateQueries({ queryKey: conversationQueryKey(session.id) }).catch(() => {});
				}
			}
			return result;
		},
		onSuccess: (result) => {
			if (result.status === "not_resumable") {
				setRestoreUnavailable(true);
				return;
			}
			if (result.status === "error" && result.code !== "SESSION_NOT_RESTORABLE") {
				setRestoreError(result.message);
			}
		},
		onError: (err) => {
			setRestoreError(err instanceof Error ? err.message : t("terminal.unableRestore"));
		},
	});

	const mergedPr = findMergedSessionPR(session);
	const quickSession = isQuickSessionWorkspace(session.workspaceId, workspace);
	const timestampSource = mergedPr?.updatedAt || session.updatedAt;
	const formattedTime = parseTimestampMs(timestampSource) > 0 && timestampSource ? formatTimeCompact(timestampSource) : "";
	const canRestore =
		session.cloud?.shared !== true &&
		!contentExpired &&
		!session.movedTo &&
		!session.cloud?.movedAway;
	const canDelete = !session.cloud;

	const goBackToBoard = () => {
		if (quickSession || !session.workspaceId) {
			void navigate({ to: "/" });
			return;
		}
		writeLastProjectTab(session.workspaceId, "board");
		void navigate(projectNavigateTarget(session.workspaceId, sessionHostId));
	};

	const restoreLabel = isRestoring ? t("shell.session.archived.restoring") : t("shell.session.archived.restore");
	const backLabel = quickSession ? t("shell.session.archived.backToHome") : t("shell.session.archived.backToBoard");

	return (
		<>
			<div
				role="status"
				className="bhq-arc-banner text-control"
				data-testid="session-archived-banner"
				data-archived-pr={mergedPr ? String(mergedPr.number) : undefined}
			>
				<div className="bhq-arc-banner-copy">
					<span className="bhq-arc-banner-main">
						<Archive className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
						<span className="font-medium text-foreground" data-testid="session-archived-banner-message">
							{mergedPr
								? t("shell.session.archived.mergedBanner", { number: mergedPr.number })
								: t("shell.session.archived.readOnlyBanner")}
						</span>
						{formattedTime ? (
							<span className="bhq-arc-banner-time" data-testid="session-archived-banner-time">
								{formattedTime}
							</span>
						) : null}
					</span>
					<span className="bhq-arc-banner-hint text-xs" data-testid="session-archived-readonly-hint">
						<Lock className="size-icon-xs shrink-0" aria-hidden="true" />
						<span>{t("shell.session.archived.readOnlyHint")}</span>
					</span>
					{restoreError ? (
						<span role="alert" className="text-xs text-destructive" data-testid="session-archived-restore-error">
							{restoreError}
						</span>
					) : null}
				</div>

				<div className="bhq-arc-banner-actions">
					<Button
						type="button"
						size="sm"
						variant="secondary"
						data-testid="session-archived-back-to-board"
						onClick={goBackToBoard}
					>
						<ArrowLeft className="size-icon-xs" aria-hidden="true" />
						<span>{backLabel}</span>
					</Button>

					{canDelete ? (
						<Button
							type="button"
							size="sm"
							variant="destructive"
							data-testid="session-archived-delete"
							disabled={isRestoring}
							onClick={() => setDeleteOpen(true)}
						>
							<Trash2 className="size-icon-xs" aria-hidden="true" />
							<span>{t("shell.session.archived.delete")}</span>
						</Button>
					) : null}

					{canRestore ? (
						<Button
							type="button"
							size="sm"
							variant="primary"
							data-testid="session-archived-restore"
							disabled={isRestoring}
							onClick={() => restore.mutate()}
						>
							<RotateCcw className={cn("size-icon-xs", isRestoring && "animate-spin")} aria-hidden="true" />
							<span>{restoreLabel}</span>
						</Button>
					) : null}
				</div>
			</div>

			{canDelete && deleteOpen ? (
				<DeleteArchivedSessionDialog
					open={deleteOpen}
					onOpenChange={setDeleteOpen}
					session={session}
					onDeleted={goBackToBoard}
				/>
			) : null}

			{restoreUnavailable ? (
				<RestoreUnavailableDialog
					open={restoreUnavailable}
					session={session}
					hostId={sessionHostId}
					onOpenChange={setRestoreUnavailable}
					onRecreated={(newSessionId) => {
						void navigate(sessionNavigateTarget(session.workspaceId, newSessionId, sessionHostId));
					}}
				/>
			) : null}
		</>
	);
}
