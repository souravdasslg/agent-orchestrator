import { createFileRoute, Navigate } from "@tanstack/react-router";
import { ArchivePage } from "../components/shell/ArchivePage";
import { validateArchiveRouteParams } from "../lib/shell/fork-routes";
import { shellEnabled } from "../lib/shell/shell-flag";

export const Route = createFileRoute("/_shell/archive")({
	validateSearch: validateArchiveRouteParams,
	component: ArchiveRoute,
});

function ArchiveRoute() {
	const { project } = Route.useSearch();
	if (!shellEnabled()) return <Navigate to="/" replace />;
	return <ArchivePage projectId={project} />;
}
