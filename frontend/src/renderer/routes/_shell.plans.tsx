// Fork addition (Plans). /plans route: live view of every plan across AO
// sessions, crew jobs, and Claude Code. Redirects home when the plans switch is off.

import { createFileRoute, Navigate, useNavigate, useRouter } from "@tanstack/react-router";
import { useMemo, useRef } from "react";
import { PlansPage } from "../components/plans/PlansPage";
import { useWorkspaceQuery } from "../hooks/useWorkspaceQuery";
import { plansEnabled } from "../lib/plans/plans-flag";
import { plansBridge, showPlansTarget, usePlansWindow } from "../lib/plans/plans-window";
import { usePageEscape } from "../lib/shell/page-escape";
import { useNeedsYouForWorkspaces } from "../lib/shell/use-needs-you";
import { forkHidesCloud, forkHidesGlobalSettingsSection } from "../lib/shell/shell-flags";
import { CLOUD_PROJECT_KIND, STANDALONE_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../types/workspace";

export const Route = createFileRoute("/_shell/plans")({
	validateSearch: (search: Record<string, unknown>): { plan?: string; project?: string; step?: string } => ({
		plan: typeof search.plan === "string" && search.plan ? search.plan : undefined,
		project: typeof search.project === "string" && search.project ? search.project : undefined,
		step: typeof search.step === "string" && search.step ? search.step : undefined,
	}),
	component: PlansRoute,
});

function PlansRoute() {
	const navigate = useNavigate();
	const { plan, project, step } = Route.useSearch();
	const bridge = plansBridge();
	const popoutState = usePlansWindow();
	const workspaces = useWorkspaceQuery({ includeCloud: !forkHidesCloud() }).data;

	const projects = useMemo(() => {
		const hideCloud = forkHidesCloud();
		const hideRemote = forkHidesGlobalSettingsSection("remoteHosts");
		return (workspaces ?? [])
			.filter(
				(ws) =>
					ws.id !== STANDALONE_WORKSPACE_ID &&
					ws.kind !== STANDALONE_PROJECT_KIND &&
					!ws.standaloneAgent &&
					(!hideCloud || ws.kind !== CLOUD_PROJECT_KIND) &&
					(!hideRemote || !ws.hostId),
			)
			.map((ws) => ({ id: ws.id, name: ws.name }));
	}, [workspaces]);

	const router = useRouter();
	const openedHere = useRef(false);
	const { items: needsYou } = useNeedsYouForWorkspaces(workspaces ?? []);

	usePageEscape({ enabled: plansEnabled() });

	if (!plansEnabled()) {
		return <Navigate to="/" replace />;
	}

	return (
		<PlansPage
			initialPlanId={plan}
			initialStepId={step}
			projectId={project}
			projects={projects}
			needsYou={needsYou}
			mode={popoutState.open ? "popout" : "main"}
			keepOnTop={popoutState.keepOnTop}
			onProjectChange={(nextProjectId) =>
				void navigate({
					to: "/plans",
					search: { plan: undefined, project: nextProjectId },
					replace: true,
				})
			}
			onPlanChange={(planId) => {
				if (planId === undefined && openedHere.current && router.history.canGoBack()) router.history.back();
				else void navigate({ to: "/plans", search: { plan: planId, project }, replace: planId === undefined });
				openedHere.current = planId !== undefined;
			}}
			onPopOut={bridge ? (planId) => void bridge.popOut(planId) : undefined}
			onDockBack={bridge ? (planId) => void bridge.dockBack(planId) : undefined}
			onToggleKeepOnTop={bridge ? () => void bridge.setKeepOnTop(!popoutState.keepOnTop) : undefined}
			onOpenTarget={(target) => showPlansTarget(navigate, target)}
		/>
	);
}
