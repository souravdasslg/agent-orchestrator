// Fork addition (Plans). /plans route: live view of every plan across AO
// sessions, crew jobs, and Claude Code. Redirects home when the plans switch is off.

import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { PlansPage } from "../components/plans/PlansPage";
import { plansEnabled } from "../lib/plans/plans-flag";
import { showCrewRoom, showSession, showStudio } from "../lib/studio/studio-routes";

export const Route = createFileRoute("/_shell/plans")({
	validateSearch: (search: Record<string, unknown>): { plan?: string; project?: string } => ({
		plan: typeof search.plan === "string" && search.plan ? search.plan : undefined,
		project: typeof search.project === "string" && search.project ? search.project : undefined,
	}),
	component: PlansRoute,
});

function PlansRoute() {
	const navigate = useNavigate();
	const { plan, project } = Route.useSearch();

	if (!plansEnabled()) {
		return <Navigate to="/" replace />;
	}

	return (
		<PlansPage
			initialPlanId={plan}
			projectId={project}
			mode="main"
			onOpenSession={(projectId, sessionId) => showSession(navigate, projectId, sessionId)}
			onOpenBoard={(projectId) => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(projectId, jobId) => showCrewRoom(navigate, projectId, jobId)}
			onOpenStudio={(projectId) => showStudio(navigate, projectId)}
		/>
	);
}
