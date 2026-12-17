// Fork addition (Crew). Sibling route /projects/<id>/crew/manage for managing
// a project's crew: members, rules, pinned context, memory, and copy.
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { CrewManagePage } from "../components/crew/manage/CrewManagePage";
import { useCrewAvailable } from "../hooks/useCrew";
import { useWorkspaceQuery } from "../hooks/useWorkspaceQuery";
import { usePageEscape } from "../lib/shell/page-escape";

export const Route = createFileRoute("/_shell/projects/$projectId_/crew_/manage")({
	component: CrewManageRoute,
});

function CrewManageRoute() {
	const { projectId } = Route.useParams();
	const available = useCrewAvailable(projectId);
	const workspaces = useWorkspaceQuery();
	usePageEscape({ enabled: Boolean(available) });
	if (available === false) return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
	if (!available) return null;
	const projectName = workspaces.data?.find((item) => item.id === projectId)?.name ?? projectId;
	return <CrewManagePage projectId={projectId} projectName={projectName} />;
}
