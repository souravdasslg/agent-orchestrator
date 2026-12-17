// Fork addition (Shell). Breadcrumb for session and crew session pages:
// "Project › Session" or "Quick sessions › Session".

import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "@/components/app-icons";
import { projectNavigateTarget } from "../../lib/navigate-to-session";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { cn } from "../../lib/utils";
import {
	isScratchpadWorkspace,
	STANDALONE_WORKSPACE_ID,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import "./session-header.css";

/** Set by SessionHeader so CenterPane's leading slot avoids duplicating the crumb. */
export const SessionHeaderPresenceContext = createContext(false);

export interface SessionCrumbProps {
	session?: WorkspaceSession;
	workspace?: WorkspaceSummary;
	projectId?: string;
	projectName?: string;
	sessionTitle?: string;
	hostId?: string;
	className?: string;
	/** When true, yields if rendered inside a SessionHeader subtree. */
	skipWhenInsideHeader?: boolean;
	onParentClick?: () => void;
}

export function isQuickSessionWorkspace(
	workspaceId: string | undefined,
	workspace?: Pick<WorkspaceSummary, "kind" | "standaloneAgent">,
): boolean {
	return workspaceId === STANDALONE_WORKSPACE_ID || isScratchpadWorkspace(workspace);
}

export function SessionCrumb({
	session,
	workspace,
	projectId: projectIdProp,
	projectName: projectNameProp,
	sessionTitle: sessionTitleProp,
	hostId: hostIdProp,
	className,
	skipWhenInsideHeader = false,
	onParentClick,
}: SessionCrumbProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const insideHeader = useContext(SessionHeaderPresenceContext);

	if (skipWhenInsideHeader && insideHeader) return null;

	const projectId = projectIdProp ?? session?.workspaceId ?? workspace?.id;
	const hostId = hostIdProp ?? session?.hostId ?? workspace?.hostId;
	const title = sessionTitleProp ?? session?.title ?? session?.id;
	if (!title && !projectId) return null;

	const quickSession = isQuickSessionWorkspace(projectId, workspace);
	const parentLabel = quickSession
		? t("shell.session.quickSessions")
		: (projectNameProp ?? workspace?.name ?? session?.workspaceName ?? projectId ?? t("shell.session.quickSessions"));

	const handleParentClick = () => {
		if (onParentClick) {
			onParentClick();
			return;
		}
		if (quickSession || !projectId) {
			void navigate({ to: "/" });
			return;
		}
		writeLastProjectTab(projectId, "board");
		void navigate(projectNavigateTarget(projectId, hostId));
	};

	return (
		<nav
			aria-label={t("common.breadcrumb")}
			className={cn("bhq-crumb [-webkit-app-region:no-drag]", className)}
			data-testid="session-crumb"
			data-quick-session={quickSession ? "true" : "false"}
		>
			<button
				type="button"
				className="bhq-crumb-parent"
				data-testid="session-crumb-parent"
				onClick={handleParentClick}
			>
				{parentLabel}
			</button>
			<ChevronRight className="bhq-crumb-sep size-icon-xs" aria-hidden="true" />
			<span className="bhq-crumb-current" aria-current="page" data-testid="session-crumb-current">
				{title}
			</span>
		</nav>
	);
}
