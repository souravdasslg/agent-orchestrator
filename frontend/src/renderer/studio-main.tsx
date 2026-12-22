/**
 * Fork addition (Crew). The Studio window's page: one project's Studio and
 * nothing else of the app. The main window's runtimes (analytics, telemetry,
 * sign-in, notifications, the native theme and window settings) never start a
 * second time here; this page only reads the theme, the language and the
 * daemon's address, and asks main for the rest through window.aoStudio.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import "./styles.css";
import "./fork/fork.css";
import { StudioScreen } from "./components/studio/StudioScreen";
import { TooltipProvider } from "./components/ui/tooltip";
import { appI18n } from "./i18n";
import { bootstrapPopOutWindow } from "./lib/popout-window";
import { connectStudioEvents } from "./lib/studio/studio-events";
import { studioBridge } from "./lib/studio/studio-window";
import { studioProjectFromHash, studioWindowHash } from "../shared/studio-window";

bootstrapPopOutWindow();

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

// Memory router provides TanStack Router context for shared panels without mutating window.location.hash.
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
	history: createMemoryHistory({ initialEntries: ["/"] }),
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
