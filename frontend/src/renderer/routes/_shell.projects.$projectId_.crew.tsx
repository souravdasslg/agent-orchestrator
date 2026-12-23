// Fork addition (Crew). /projects/<id>/crew?job=<id>&member=<id>: a crew
// session view. With no job given it opens the session waiting for your yes,
// else the newest open one, else the newest. When crew sessions are unavailable
// for a project under the shell, shows a plain message instead of redirecting.
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CrewRoom } from "../components/crew/CrewRoom";
import { PageTopbar } from "../components/PageTopbar";
import { useSessionParent } from "../components/shell/SessionCrumb";
import { ShellHeader } from "../components/shell/ShellHeader";
import { useCrewJobs, useCrewJobsAvailable } from "../hooks/useCrew";
import { useWorkspaceQuery } from "../hooks/useWorkspaceQuery";
import { jobToOpen } from "../lib/crew/crew-jobs";
import { dismissRunningTurn, usePageEscape } from "../lib/shell/page-escape";
import { shellEnabled } from "../lib/shell/shell-flag";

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
	const shellOn = shellEnabled();
	usePageEscape({ enabled: available !== undefined, onDismissLayer: dismissRunningTurn });
	if (available === false) {
		if (shellOn) return <CrewUnavailableView projectId={projectId} />;
		return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
	}
	// Nothing to draw for the moment the project list takes to load.
	return available ? <CrewRouteBody projectId={projectId} /> : null;
}

function CrewRoutePlaceholder({
	projectId,
	projectName,
	shellOn,
	testId,
	role,
	message,
}: {
	projectId: string;
	projectName: string;
	shellOn: boolean;
	testId: string;
	role: "alert" | "status";
	message: string;
}) {
	const { t } = useTranslation();
	const parent = useSessionParent({ projectId, projectName });
	return (
		<div className="flex h-full min-h-0 flex-col bg-background text-foreground" data-testid={testId}>
			{shellOn ? (
				<ShellHeader
					title={t("crew.session.title")}
					parent={{ label: parent.label, onSelect: parent.onSelect, testId: "session-crumb-parent" }}
				/>
			) : (
				<PageTopbar />
			)}
			<p className="grid min-h-0 flex-1 place-items-center p-6 text-center text-sm text-muted-foreground" role={role}>
				{message}
			</p>
		</div>
	);
}

export function CrewUnavailableView({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery();
	const projectName = workspaces.data?.find((item) => item.id === projectId)?.name ?? projectId;
	return (
		<CrewRoutePlaceholder
			projectId={projectId}
			projectName={projectName}
			shellOn
			testId="crew-room-unavailable"
			role="status"
			message={t("crew.session.unavailable")}
		/>
	);
}

function CrewRouteBody({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const shellOn = shellEnabled();
	const { job: jobId, member: memberId } = Route.useSearch();
	const workspaces = useWorkspaceQuery();
	const jobs = useCrewJobs(projectId);
	const job = jobs.data?.find((item) => item.id === jobId) ?? jobToOpen(jobs.data ?? []);
	const projectName = workspaces.data?.find((item) => item.id === projectId)?.name ?? projectId;
	if (job) return <CrewRoom job={job} projectName={projectName} selectedMemberId={memberId} />;
	const message = jobs.error
		? t(shellOn ? "crew.session.error" : "crew.room.error", { message: jobs.error.message })
		: jobs.isLoading
			? t(shellOn ? "crew.session.loading" : "crew.room.loading")
			: t(shellOn ? "crew.session.none" : "crew.room.none");
	return (
		<CrewRoutePlaceholder
			projectId={projectId}
			projectName={projectName}
			shellOn={shellOn}
			testId="crew-room-empty"
			role={jobs.error ? "alert" : "status"}
			message={message}
		/>
	);
}
