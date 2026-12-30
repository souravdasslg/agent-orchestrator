// Fork addition (Team). /team route: what everyone's agents are doing. It is
// there only while Builder HQ is connected to a team program.
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { TeamPage } from "../components/team/TeamPage";
import { shellEnabled } from "../lib/shell/shell-flag";
import { useTeamLink } from "../lib/team/team-link";

export const Route = createFileRoute("/_shell/team")({
	component: TeamRoute,
});

function TeamRoute() {
	const link = useTeamLink((state) => state.link);
	if (!shellEnabled() || !link) return <Navigate to="/" replace />;
	return <TeamPage />;
}
