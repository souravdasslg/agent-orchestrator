// Fork addition (Specs). /projects/$projectId/specs: project Specs tab (Files, Graph, Change review).
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ProjectHeader } from "../components/shell/ProjectHeader";
import { SpecsPage } from "../components/specs/SpecsPage";
import { shellEnabled } from "../lib/shell/shell-flag";

interface SpecsSearchParams {
	view?: "files" | "graph";
	feature?: string;
	rule?: string;
}

export const Route = createFileRoute("/_shell/projects/$projectId_/specs")({
	validateSearch: (search: Record<string, unknown>): SpecsSearchParams => ({
		view: search.view === "graph" ? "graph" : search.view === "files" ? "files" : undefined,
		feature: typeof search.feature === "string" ? search.feature : undefined,
		rule: typeof search.rule === "string" ? search.rule : undefined,
	}),
	component: SpecsRoute,
});

function SpecsRoute() {
	const { projectId } = Route.useParams();
	const { view, feature, rule } = Route.useSearch();
	const navigate = useNavigate();
	const page = (
		<SpecsPage
			projectId={projectId}
			initialView={view ?? "files"}
			linked={feature ? { featureId: feature, ruleId: rule } : undefined}
			onOpenSession={(sessionId) => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId, sessionId } })}
			onOpenPlan={(planId) => void navigate({ to: "/plans", search: { plan: planId } })}
		/>
	);
	if (!shellEnabled()) return page;
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
			<ProjectHeader projectId={projectId} activeTab="specs" />
			{page}
		</div>
	);
}
