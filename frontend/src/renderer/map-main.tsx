/**
 * Fork addition (Map). The Map pop-out window entry point, mirroring studio-main.tsx.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createHashHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import "./styles.css";
import { MapShell } from "./components/map/MapShell";
import { TooltipProvider } from "./components/ui/tooltip";
import { appI18n } from "./i18n";
import { refreshDaemonStatus } from "./lib/daemon-status";
import { mapBridge } from "./lib/map/map-window";
import { readStoredNewDesktopUi } from "./lib/new-desktop-ui";
import { applyDocumentTheme, applyDocumentThemeStyle, readStoredThemePreference, readStoredThemeStyle, resolveTheme } from "./lib/theme";
import { useLocaleStore } from "./stores/locale-store";
import { mapHashQuery, mapProjectFromHash, mapWindowHash } from "../shared/map-window";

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

const readHash = () => window.location.hash;

function MapPopoutWindow() {
	const hash = useSyncExternalStore(subscribeHash, readHash);
	const projectId = mapProjectFromHash(hash);
	const bridge = mapBridge();
	if (!projectId) return null;
	const params = mapHashQuery(hash);
	const rawTab = params.get("tab");
	const initialTab = rawTab === "overview" || rawTab === "trace" || rawTab === "data" || rawTab === "changes" ? rawTab : undefined;
	const initialCrewJobId = params.get("job") || undefined;
	return (
		<MapShell
			key={`${projectId}:${initialTab ?? ""}:${initialCrewJobId ?? ""}`}
			projectId={projectId}
			mode="window"
			initialTab={initialTab}
			initialCrewJobId={initialCrewJobId}
			onOpenRoom={(jobId) => {
				if (bridge) void bridge.openRoom(jobId ? { projectId, jobId } : { projectId });
			}}
			onSwitchProject={(id) => {
				if (bridge) void bridge.popOut(id);
				else window.location.hash = mapWindowHash(id);
			}}
		/>
	);
}

const mapRootRoute = createRootRoute({
	component: () => (
		<>
			<MapPopoutWindow />
			<Outlet />
		</>
	),
});
const mapCatchAllRoute = createRoute({ getParentRoute: () => mapRootRoute, path: "$", component: () => null });
const mapIndexRoute = createRoute({ getParentRoute: () => mapRootRoute, path: "/", component: () => null });
const mapRouter = createRouter({
	history: createHashHistory(),
	routeTree: mapRootRoute.addChildren([mapIndexRoute, mapCatchAllRoute]),
});

createRoot(document.getElementById("root") as HTMLElement).render(
	<I18nextProvider i18n={appI18n}>
		<QueryClientProvider client={queryClient}>
			<TooltipProvider>
				<RouterProvider router={mapRouter} />
			</TooltipProvider>
		</QueryClientProvider>
	</I18nextProvider>,
);
