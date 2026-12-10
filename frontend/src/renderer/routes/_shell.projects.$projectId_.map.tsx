// Fork addition (Map). /projects/$projectId/map: the live codebase map over the main window.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { MapShell } from "../components/map/MapShell";
import { showCrewRoom, showStudio } from "../lib/studio/studio-routes";
import { showMap } from "../lib/map/map-routes";

export const Route = createFileRoute("/_shell/projects/$projectId_/map")({
	component: MapRoute,
});

function MapRoute() {
	const { projectId } = Route.useParams();
	const navigate = useNavigate();
	void showStudio;
	return (
		<MapShell
			key={projectId}
			projectId={projectId}
			mode="main"
			onExit={() => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(jobId) => showCrewRoom(navigate, projectId, jobId)}
			onSwitchProject={(id) => showMap(navigate, id)}
		/>
	);
}
