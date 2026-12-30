// Fork addition (Crew). /projects/<id>/studio: the project's Studio as a
// project tab under the Builder HQ shell (or full-window overlay when shell is
// off). Shows a plain message when crews are unavailable under the shell.
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ProjectHeader } from "../components/shell/ProjectHeader";
import { type StudioPlace, StudioScreen } from "../components/studio/StudioScreen";
import { useCrewJobsAvailable } from "../hooks/useCrew";
import { usePageEscape } from "../lib/shell/page-escape";
import { shellEnabled } from "../lib/shell/shell-flag";
import { showCrewRoom, showSession, showStudio, startCrewJob } from "../lib/studio/studio-routes";

export const Route = createFileRoute("/_shell/projects/$projectId_/studio")({
	component: StudioRoute,
});

function StudioUnavailableView({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	usePageEscape();
	return (
		<div
			className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground"
			data-testid="studio-unavailable"
		>
			<ProjectHeader projectId={projectId} activeTab="studio" />
			<p className="grid min-h-0 flex-1 place-items-center p-6 text-center text-sm text-muted-foreground" role="status">
				{t("studio.unavailable")}
			</p>
		</div>
	);
}

function StudioRoute() {
	const { projectId } = Route.useParams();
	const navigate = useNavigate();
	const available = useCrewJobsAvailable(projectId);
	const embeddedInShell = shellEnabled();
	if (available === false) {
		if (embeddedInShell) return <StudioUnavailableView projectId={projectId} />;
		return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
	}
	// Nothing to draw for the moment the project list takes to load.
	if (!available) return null;
	const openPlace = (place: StudioPlace) => {
		if (place === "artifacts") void navigate({ to: "/artifacts" });
		else void navigate({ to: `/projects/$projectId/${place}`, params: { projectId } });
	};
	const studio = (
		<StudioScreen
			key={projectId}
			projectId={projectId}
			mode="main"
			embeddedInShell={embeddedInShell}
			onExit={() => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(jobId) => showCrewRoom(navigate, projectId, jobId)}
			onOpenSession={(sessionId, tab) => showSession(navigate, projectId, sessionId, tab)}
			onStartJob={() => startCrewJob(projectId)}
			onSwitchProject={(id) => showStudio(navigate, id)}
			onOpenPlan={(plan) => void navigate({ to: "/plans", search: { plan } })}
			onOpenPlace={openPlace}
		/>
	);
	if (!embeddedInShell) return studio;
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
			<ProjectHeader projectId={projectId} activeTab="studio" />
			{studio}
		</div>
	);
}
