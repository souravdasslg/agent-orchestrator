/**
 * Fork addition (Crew). The Studio window's page: one project's Studio and
 * nothing else of the app. The main window's runtimes (analytics, telemetry,
 * sign-in, notifications, the native theme and window settings) never start a
 * second time here; this page only reads the theme, the language and the
 * daemon's address, and asks main for the rest through window.aoStudio.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHashHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import "./styles.css";
import { StudioScreen } from "./components/studio/StudioScreen";
import { TooltipProvider } from "./components/ui/tooltip";
import { appI18n } from "./i18n";
import { refreshDaemonStatus } from "./lib/daemon-status";
import { readStoredNewDesktopUi } from "./lib/new-desktop-ui";
import { connectStudioEvents } from "./lib/studio/studio-events";
import { studioBridge } from "./lib/studio/studio-window";
import { applyDocumentTheme, applyDocumentThemeStyle, readStoredThemePreference, readStoredThemeStyle, resolveTheme } from "./lib/theme";
import { useLocaleStore } from "./stores/locale-store";
import { studioProjectFromHash, studioWindowHash } from "../shared/studio-window";

/** The daemon can restart on another port; main tells only the main window, so this page asks. */
const DAEMON_STATUS_POLL_MS = 5_000;

/** The look the main window has: its theme, palette and interface, read from the settings both windows share. */
function applyLook() {
	applyDocumentTheme(resolveTheme(readStoredThemePreference()));
	applyDocumentThemeStyle(readStoredThemeStyle());
	if (readStoredNewDesktopUi()) document.documentElement.dataset.newDesktopUi = "true";
	else delete document.documentElement.dataset.newDesktopUi;
}

applyLook();
// A change in the main window's settings arrives here as a storage event; the system theme as a media change.
window.addEventListener("storage", applyLook);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyLook);
void useLocaleStore.getState().load();
void refreshDaemonStatus().catch(() => undefined);
window.setInterval(() => void refreshDaemonStatus().catch(() => undefined), DAEMON_STATUS_POLL_MS);

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });
const stopStudioEvents = connectStudioEvents(queryClient);
window.addEventListener("beforeunload", stopStudioEvents);

function subscribeHash(listener: () => void) {
	window.addEventListener("hashchange", listener);
	return () => window.removeEventListener("hashchange", listener);
}

const readProject = () => studioProjectFromHash(window.location.hash);

function StudioWindow() {
	const projectId = useSyncExternalStore(subscribeHash, readProject);
	const bridge = studioBridge();
	if (!projectId) return null;
	return (
		<StudioScreen
			key={projectId}
			projectId={projectId}
			mode="window"
			onOpenRoom={(jobId) => {
				if (bridge) void bridge.openRoom(jobId ? { projectId, jobId } : { projectId });
			}}
			onOpenSession={(sessionId, tab) => {
				if (bridge) void bridge.openSession(tab ? { projectId, sessionId, tab } : { projectId, sessionId });
			}}
			onStartJob={() => {
				if (bridge) void bridge.openRoom({ projectId, start: true });
			}}
			onSwitchProject={(id) => {
				if (bridge) void bridge.popOut(id);
				else window.location.hash = studioWindowHash(id);
			}}
		/>
	);
}

// Hash router provides TanStack Router context for shared panels (such as SessionInspector's useNavigate).
const studioRootRoute = createRootRoute({
	component: () => (
		<>
			<StudioWindow />
			<Outlet />
		</>
	),
});
const studioCatchAllRoute = createRoute({
	getParentRoute: () => studioRootRoute,
	path: "$",
	component: () => null,
});
const studioIndexRoute = createRoute({
	getParentRoute: () => studioRootRoute,
	path: "/",
	component: () => null,
});
const studioRouter = createRouter({
	history: createHashHistory(),
	routeTree: studioRootRoute.addChildren([studioIndexRoute, studioCatchAllRoute]),
});

createRoot(document.getElementById("root") as HTMLElement).render(
	<I18nextProvider i18n={appI18n}>
		<QueryClientProvider client={queryClient}>
			<TooltipProvider>
				<RouterProvider router={studioRouter} />
			</TooltipProvider>
		</QueryClientProvider>
	</I18nextProvider>,
);
