// Fork addition (Crew). Top breadcrumb bar and Escape-to-Home fallback for
// the New session / New quick session screen when the shell is enabled.
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useRemoteWorkspaces, useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { isOverlayLayerOpen } from "../../lib/shell/page-escape";
import { isQuickSessionWorkspace, SessionCrumb } from "../shell/SessionCrumb";
import "./crew-session.css";

export function NewSessionHeader({
	projectId,
	hostId,
	report,
	pending,
}: {
	projectId: string;
	hostId?: string;
	report?: boolean;
	pending?: boolean;
}) {
	const { t } = useTranslation();
	const router = useRouter();
	const localWorkspaces = useWorkspaceQuery({ enabled: !report && !hostId }).data ?? [];
	const remoteWorkspaces = useRemoteWorkspaces({ enabled: !report && Boolean(hostId) }).data ?? [];
	const workspaces = hostId ? remoteWorkspaces.filter((workspace) => workspace.hostId === hostId) : localWorkspaces;
	const workspace = workspaces.find((item) => item.id === projectId);

	// NewChatPage already walks history back when history exists; when /new is
	// entered with no prior history, fall back to Home per the Esc rule.
	useEffect(() => {
		if (report) return;
		let capturedOverlayEvent: KeyboardEvent | null = null;
		const onCapture = (event: KeyboardEvent) => {
			if (
				event.key !== "Escape" ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				event.repeat
			) {
				return;
			}
			capturedOverlayEvent = isOverlayLayerOpen() ? event : null;
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			const hadOverlay = capturedOverlayEvent === event;
			if (hadOverlay) capturedOverlayEvent = null;
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.keyCode === 229 ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				event.repeat
			) {
				return;
			}
			if (pending || hadOverlay || isOverlayLayerOpen()) return;
			if (router.history.canGoBack()) return;
			event.preventDefault();
			void router.navigate({ to: "/" });
		};
		window.addEventListener("keydown", onCapture, true);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("keydown", onCapture, true);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [pending, report, router]);

	if (report) return null;

	const quickSession = isQuickSessionWorkspace(projectId, workspace);
	const title = quickSession ? t("crew.start.newQuickSessionTitle") : t("crew.start.newSessionTitle");

	return (
		<div className="bhq-new-session-bar" data-testid="new-session-header">
			<SessionCrumb
				projectId={projectId}
				workspace={workspace}
				projectName={workspace?.name}
				sessionTitle={title}
				hostId={hostId}
			/>
		</div>
	);
}
