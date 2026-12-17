import { createFileRoute } from "@tanstack/react-router";
import { PullRequestsView } from "../components/PullRequestsView";
import { ShellPullRequestsPage } from "../components/shell/ShellPullRequestsPage"; // Fork addition (Shell)
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)

function PullRequestsRoute() { // Fork addition (Shell)
	return shellEnabled() ? <ShellPullRequestsPage /> : <PullRequestsView />;
}

export const Route = createFileRoute("/_shell/pull-requests")({ component: PullRequestsRoute });
