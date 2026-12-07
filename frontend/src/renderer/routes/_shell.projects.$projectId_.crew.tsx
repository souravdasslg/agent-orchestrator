// Fork addition (Crew). /projects/<id>/crew?job=<id>: a crew job's room. With
// no job given it opens the project's newest job. Browser preview only for
// now; anywhere else it returns to the project board.
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CrewRoom } from "../components/crew/CrewRoom";
import { PageTopbar } from "../components/PageTopbar";
import { useCrewJobs } from "../hooks/useCrew";
import { useWorkspaceQuery } from "../hooks/useWorkspaceQuery";
import { crewUiEnabled } from "../lib/crew/crew-flag";

type CrewSearch = { job?: string };

export const Route = createFileRoute("/_shell/projects/$projectId_/crew")({
	validateSearch: (search: Record<string, unknown>): CrewSearch => (typeof search.job === "string" ? { job: search.job } : {}),
	component: CrewRoute,
});

function CrewRoute() {
	const { projectId } = Route.useParams();
	if (!crewUiEnabled()) return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
	return <CrewRouteBody projectId={projectId} />;
}

function CrewRouteBody({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const { job: jobId } = Route.useSearch();
	const workspaces = useWorkspaceQuery();
	const jobs = useCrewJobs(projectId);
	const job = jobs.data?.find((item) => item.id === jobId) ?? jobs.data?.[0];
	const projectName = workspaces.data?.find((item) => item.id === projectId)?.name ?? projectId;
	if (job) return <CrewRoom key={job.id} job={job} projectName={projectName} />;
	return (
		<div className="flex h-full min-h-0 flex-col bg-background" data-testid="crew-room-empty">
			<PageTopbar />
			<p className="grid min-h-0 flex-1 place-items-center p-6 text-center text-sm text-muted-foreground" role={jobs.error ? "alert" : "status"}>
				{jobs.error ? t("crew.room.error", { message: jobs.error.message }) : jobs.isLoading ? t("crew.room.loading") : t("crew.room.none")}
			</p>
		</div>
	);
}
