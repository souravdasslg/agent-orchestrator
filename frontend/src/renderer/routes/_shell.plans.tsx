// Fork addition (Plans). /plans route: live view of every plan across AO
// sessions, crew jobs, and Claude Code. Redirects home when the plans switch is off.

import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { PlansPage } from "../components/plans/PlansPage";
import { plansEnabled } from "../lib/plans/plans-flag";
import { plansBridge, usePlansWindow } from "../lib/plans/plans-window";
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
	const bridge = plansBridge();
	const popoutState = usePlansWindow();

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			const target = event.target as HTMLElement | null;
			if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
			void navigate({ to: "/" });
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [navigate]);

	if (!plansEnabled()) {
		return <Navigate to="/" replace />;
	}

	return (
		<PlansPage
			initialPlanId={plan}
			projectId={project}
			mode={popoutState.open ? "popout" : "main"}
			keepOnTop={popoutState.keepOnTop}
			onPopOut={bridge ? (planId) => void bridge.popOut(planId) : undefined}
			onDockBack={bridge ? (planId) => void bridge.dockBack(planId) : undefined}
			onToggleKeepOnTop={bridge ? () => void bridge.setKeepOnTop(!popoutState.keepOnTop) : undefined}
			onOpenSession={(projectId, sessionId) => showSession(navigate, projectId, sessionId)}
			onOpenBoard={(projectId) => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(projectId, jobId) => showCrewRoom(navigate, projectId, jobId)}
			onOpenStudio={(projectId) => showStudio(navigate, projectId)}
		/>
	);
}
