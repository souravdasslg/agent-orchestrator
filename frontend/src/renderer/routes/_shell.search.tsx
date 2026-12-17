import { createFileRoute, Navigate } from "@tanstack/react-router";
import { SearchResultsPage } from "../components/shell/SearchResultsPage";
import { validateSearchRouteParams } from "../lib/shell/fork-routes";
import { shellEnabled } from "../lib/shell/shell-flag";

export const Route = createFileRoute("/_shell/search")({
	validateSearch: validateSearchRouteParams,
	component: SearchRoute,
});

function SearchRoute() {
	const { q } = Route.useSearch();
	if (!shellEnabled()) return <Navigate to="/" replace />;
	return <SearchResultsPage query={q} />;
}
