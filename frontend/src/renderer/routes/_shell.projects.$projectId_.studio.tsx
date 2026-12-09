// Fork addition (Crew). /projects/<id>/studio: the project's crew floor over the
// whole main window; Exit studio (or Escape) returns to the board. Where the
// crew's engine runs no jobs, and for a project that can't have a crew, it
// returns to the board straight away.
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { StudioScreen } from "../components/studio/StudioScreen";
import { useCrewJobsAvailable } from "../hooks/useCrew";
import { showCrewRoom, showSession, showStudio, startCrewJob } from "../lib/studio/studio-routes";

export const Route = createFileRoute("/_shell/projects/$projectId_/studio")({
	component: StudioRoute,
});

function StudioRoute() {
	const { projectId } = Route.useParams();
	const navigate = useNavigate();
	const available = useCrewJobsAvailable(projectId);
	if (available === false) return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
	// Nothing to draw for the moment the project list takes to load.
	if (!available) return null;
	return (
		<StudioScreen
			key={projectId}
			projectId={projectId}
			mode="main"
			onExit={() => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(jobId) => showCrewRoom(navigate, projectId, jobId)}
			onOpenSession={(sessionId, tab) => showSession(navigate, projectId, sessionId, tab)}
			onStartJob={() => startCrewJob(projectId)}
			onSwitchProject={(id) => showStudio(navigate, id)}
		/>
	);
}
