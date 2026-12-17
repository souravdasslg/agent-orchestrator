// Fork addition (Map). /projects/$projectId/map: the live codebase map over the main window.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { MapShell, type MapTab } from "../components/map/MapShell";
import { ProjectHeader } from "../components/shell/ProjectHeader";
import { shellEnabled } from "../lib/shell/shell-flag";
import { showCrewRoom } from "../lib/studio/studio-routes";

interface MapSearchParams {
	tab?: MapTab;
	job?: string;
}

const VALID_TABS = new Set<MapTab>(["overview", "trace", "data", "changes"]);

export const Route = createFileRoute("/_shell/projects/$projectId_/map")({
	validateSearch: (search: Record<string, unknown>): MapSearchParams => ({
		tab: typeof search.tab === "string" && VALID_TABS.has(search.tab as MapTab) ? (search.tab as MapTab) : undefined,
		job: typeof search.job === "string" && search.job.length > 0 ? search.job : undefined,
	}),
	component: MapRoute,
});

function MapRoute() {
	const { projectId } = Route.useParams();
	const { tab, job } = Route.useSearch();
	const navigate = useNavigate();
	const embeddedInShell = shellEnabled();
	const shell = (
		<MapShell
			key={`${projectId}:${tab ?? ""}:${job ?? ""}`}
			projectId={projectId}
			mode="main"
			embeddedInShell={embeddedInShell}
			initialTab={tab}
			initialCrewJobId={job}
			onExit={() => void navigate({ to: "/projects/$projectId", params: { projectId } })}
			onOpenRoom={(jobId) => showCrewRoom(navigate, projectId, jobId)}
		/>
	);
	if (!embeddedInShell) return shell;
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
			<ProjectHeader projectId={projectId} activeTab="map" compact />
			{shell}
		</div>
	);
}
