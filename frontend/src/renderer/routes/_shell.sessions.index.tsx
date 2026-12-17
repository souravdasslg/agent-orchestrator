import { createFileRoute, Navigate } from "@tanstack/react-router";
import { StandaloneArchiveView } from "../components/StandaloneArchiveView";
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)
import { STANDALONE_WORKSPACE_ID } from "../types/workspace"; // Fork addition (Shell)

export const Route = createFileRoute("/_shell/sessions/")({
	component: StandaloneArchiveRoute,
});

function StandaloneArchiveRoute() {
	if (shellEnabled()) return <Navigate to="/archive" search={{ project: STANDALONE_WORKSPACE_ID }} replace />; // Fork addition (Shell)
	return <StandaloneArchiveView />;
}
