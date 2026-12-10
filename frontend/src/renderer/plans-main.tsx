/**
 * Fork addition (Plans). Standalone renderer entry for the popped-out Plans window.
 * Reads shared theme, language, and daemon status, and relays navigation to the main window via window.aoPlans.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import "./styles.css";
import { PlansPage } from "./components/plans/PlansPage";
import { TooltipProvider } from "./components/ui/tooltip";
import { appI18n } from "./i18n";
import { refreshDaemonStatus } from "./lib/daemon-status";
import { readStoredNewDesktopUi } from "./lib/new-desktop-ui";
import { plansBridge, usePlansWindow } from "./lib/plans/plans-window";
import { applyDocumentTheme, applyDocumentThemeStyle, readStoredThemePreference, readStoredThemeStyle, resolveTheme } from "./lib/theme";
import { useLocaleStore } from "./stores/locale-store";
import { planIdFromHash } from "../shared/plans-window";

const DAEMON_STATUS_POLL_MS = 5_000;

function applyLook() {
	applyDocumentTheme(resolveTheme(readStoredThemePreference()));
	applyDocumentThemeStyle(readStoredThemeStyle());
	if (readStoredNewDesktopUi()) document.documentElement.dataset.newDesktopUi = "true";
	else delete document.documentElement.dataset.newDesktopUi;
}

applyLook();
window.addEventListener("storage", applyLook);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyLook);
void useLocaleStore.getState().load();
void refreshDaemonStatus().catch(() => undefined);
window.setInterval(() => void refreshDaemonStatus().catch(() => undefined), DAEMON_STATUS_POLL_MS);

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

function subscribeHash(listener: () => void) {
	window.addEventListener("hashchange", listener);
	return () => window.removeEventListener("hashchange", listener);
}

const readPlanId = () => planIdFromHash(window.location.hash);

function PlansPopOutWindow() {
	const initialPlanId = useSyncExternalStore(subscribeHash, readPlanId);
	const winState = usePlansWindow();
	const bridge = plansBridge();

	return (
		<div className="h-screen w-screen overflow-hidden">
			<PlansPage
				initialPlanId={initialPlanId}
				mode="popout"
				keepOnTop={winState.keepOnTop}
				onToggleKeepOnTop={() => {
					if (bridge) void bridge.setKeepOnTop(!winState.keepOnTop);
				}}
				onDockBack={(planId) => {
					if (bridge) void bridge.dockBack(planId);
				}}
				onOpenSession={(projectId, sessionId) => {
					if (bridge) void bridge.openTarget({ kind: "session", projectId, sessionId });
				}}
				onOpenBoard={(projectId) => {
					if (bridge) void bridge.openTarget({ kind: "board", projectId });
				}}
				onOpenRoom={(projectId, jobId) => {
					if (bridge) void bridge.openTarget({ kind: "room", projectId, jobId });
				}}
				onOpenStudio={(projectId) => {
					if (bridge) void bridge.openTarget({ kind: "studio", projectId });
				}}
			/>
		</div>
	);
}

const container = document.getElementById("root");
if (container) {
	createRoot(container).render(
		<I18nextProvider i18n={appI18n}>
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<PlansPopOutWindow />
				</TooltipProvider>
			</QueryClientProvider>
		</I18nextProvider>,
	);
}
