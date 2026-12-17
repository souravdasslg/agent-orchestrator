// Fork addition (Shell). Shared fork menu command IDs, PR Details-tab opener,
// and renderer hooks layered over useAppMenuCommand without touching upstream
// command unions.

import { APP_MENU_COMMAND_IDS, type AppMenuActionId, type AppMenuCommandId } from "../../../shared/shortcuts";
import { FORK_EXTRA_MENU_COMMAND_IDS, isForkMenuActionId } from "../../../shared/fork-shortcuts";
import { useAppMenuAction, useAppMenuAvailable, useSessionMenuAvailable } from "../../hooks/useAppMenuCommand";
import { useUiStore } from "../../stores/ui-store";
import { LOCAL_HOST, sessionUiKey, type HostId } from "../hosts";
import type { NotificationDTO } from "../notifications";
import { samePRUrl } from "../pr-display";
import { prSidebarUrl, prSidebarView, showPRInSidebar } from "../pr-tabs";

export { FORK_EXTRA_MENU_COMMAND_IDS, isForkMenuActionId };

export const FORK_MENU_COMMAND_IDS = [
	...APP_MENU_COMMAND_IDS,
	...FORK_EXTRA_MENU_COMMAND_IDS,
] as const;

export type ForkMenuCommandId = (typeof FORK_MENU_COMMAND_IDS)[number];
export type ForkMenuActionId = AppMenuActionId | "new-project";
export type ForkAppMenuAvailability = Partial<Record<ForkMenuCommandId, boolean>>;

const PR_NOTIFICATION_TYPES = new Set([
	"ready_to_merge",
	"pr_opened",
	"pr_merged",
	"pr_closed_unmerged",
	"review_feedback",
	"review_changes_requested",
	"review_completed",
]);

export function notificationPullRequestUrl(notification: NotificationDTO): string | undefined {
	const url = (notification.target.kind === "pr" ? notification.target.prUrl : undefined) || notification.prUrl;
	return url?.trim() ? url.trim() : undefined;
}

export function isPullRequestNotification(notification: NotificationDTO): boolean {
	if (notification.target.kind === "pr") return true;
	return PR_NOTIFICATION_TYPES.has(notification.type) && Boolean(notificationPullRequestUrl(notification));
}

/**
 * Selects a session's Pull request tab inside Details and ensures the Details
 * panel is open before (or immediately upon) navigating to that session.
 */
export function openSessionPullRequestTab(
	sessionId: string,
	hostId: HostId = LOCAL_HOST,
	prUrl?: string,
): void {
	const ui = useUiStore.getState();
	const key = sessionUiKey(sessionId, hostId === LOCAL_HOST ? undefined : hostId);
	const cleanUrl = prUrl?.trim() || undefined;
	const existing = cleanUrl
		? ui.inspectorSessions[key]?.openTabs?.find((tab) => samePRUrl(prSidebarUrl(tab), cleanUrl))
		: undefined;
	const targetView = existing ?? (cleanUrl ? prSidebarView(cleanUrl) : "pr");
	if (cleanUrl) {
		showPRInSidebar(key, prSidebarUrl(targetView) ?? cleanUrl, "summary");
	}
	ui.openInspectorTab(key, targetView);
	ui.setInspectorOpen(key, true);
}

/** Enables native menu command `id` (upstream or fork) while mounted and `available`. */
export function useForkMenuAvailable(id: ForkMenuCommandId, available: boolean): void {
	useAppMenuAvailable(id as AppMenuCommandId, available);
}

/** Enables a session/project-scoped native menu command while Settings is closed. */
export function useForkSessionMenuAvailable(id: ForkMenuCommandId, available: boolean): void {
	useSessionMenuAvailable(id as AppMenuCommandId, available);
}

/** Runs `handler` when a native menu action without a keyboard shortcut is chosen. */
export function useForkMenuAction(id: ForkMenuActionId, handler: () => void): void {
	useAppMenuAction(id as AppMenuActionId, handler);
}
