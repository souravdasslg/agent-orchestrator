// Fork addition (Map). /projects/$projectId/map: the live codebase map over the main window.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { MapShell, type MapTab } from "../components/map/MapShell";
import { showCrewRoom } from "../lib/studio/studio-routes";
import { showMap } from "../lib/map/map-routes";

interface MapSearchParams {
	tab?: MapTab;
	job?: string;
}

const VALID_TABS = new Set<MapTab>(["overview", "trace", "data", "changes"]);

export const Route = createFileRoute("/_shell/projects/$projectId_/map")({
	validateSearch: (search: Record<string, unknown>): MapSearchParams => ({
		tab: typeof search.tab === "string" && VALID_TABS.has(search.tab as MapTab) ? (search.tab as MapTab) : undefined,
		job: typeof search.job === "string" && search.job.length > 0 ? search.job : undefined,
	}),
	component: MapRoute,
});

function MapRoute() {
	const { projectId } = Route.useParams();
	const { tab, job } = Route.useSearch();
	const navigate = useNavigate();
	return (
		<MapShell
			key={`${projectId}:${tab ?? ""}:${job ?? ""}`}
			projectId={projectId}
			mode="main"
			initialTab={tab}
			initialCrewJobId={job}
			onExit={() => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(jobId) => showCrewRoom(navigate, projectId, jobId)}
			onSwitchProject={(id) => showMap(navigate, id)}
		/>
	);
}
