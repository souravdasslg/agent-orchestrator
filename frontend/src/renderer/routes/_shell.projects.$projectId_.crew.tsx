// Fork addition (Crew). /projects/<id>/crew?job=<id>: a crew job's room. With
// no job given it opens the job waiting for the user's yes, else the newest
// open one, else the newest. Where the crew's engine runs no jobs (the desktop
// app for now), and for a project that can't have a crew, it returns to the
// project board.
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CrewRoom } from "../components/crew/CrewRoom";
import { PageTopbar } from "../components/PageTopbar";
import { useCrewJobs, useCrewJobsAvailable } from "../hooks/useCrew";
import { useWorkspaceQuery } from "../hooks/useWorkspaceQuery";
import { jobToOpen } from "../lib/crew/crew-jobs";
import { usePageEscape } from "../lib/shell/page-escape";

type CrewSearch = { job?: string; member?: string };

export const Route = createFileRoute("/_shell/projects/$projectId_/crew")({
	validateSearch: (search: Record<string, unknown>): CrewSearch => ({
		...(typeof search.job === "string" && search.job ? { job: search.job } : {}),
		...(typeof search.member === "string" && search.member ? { member: search.member } : {}),
	}),
	component: CrewRoute,
});

function CrewRoute() {
	const { projectId } = Route.useParams();
	const available = useCrewJobsAvailable(projectId);
	usePageEscape({ enabled: Boolean(available) });
	if (available === false) return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
	// Nothing to draw for the moment the project list takes to load.
	return available ? <CrewRouteBody projectId={projectId} /> : null;
}

function CrewRouteBody({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const { job: jobId, member: memberId } = Route.useSearch();
	const workspaces = useWorkspaceQuery();
	const jobs = useCrewJobs(projectId);
	const job = jobs.data?.find((item) => item.id === jobId) ?? jobToOpen(jobs.data ?? []);
	const projectName = workspaces.data?.find((item) => item.id === projectId)?.name ?? projectId;
	if (job) return <CrewRoom key={job.id} job={job} projectName={projectName} selectedMemberId={memberId} />;
	return (
		<div className="flex h-full min-h-0 flex-col bg-background" data-testid="crew-room-empty">
			<PageTopbar />
			<p className="grid min-h-0 flex-1 place-items-center p-6 text-center text-sm text-muted-foreground" role={jobs.error ? "alert" : "status"}>
				{jobs.error ? t("crew.room.error", { message: jobs.error.message }) : jobs.isLoading ? t("crew.room.loading") : t("crew.room.none")}
			</p>
		</div>
	);
}
