import { createFileRoute } from "@tanstack/react-router";
import { ShellUsagePage } from "../components/shell/ShellUsagePage"; // Fork addition (Shell)
import { UsageView } from "../components/usage/UsageView";
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)

function UsageRoute() { // Fork addition (Shell)
	return shellEnabled() ? <ShellUsagePage /> : <UsageView />;
}

export const Route = createFileRoute("/_shell/usage")({ component: UsageRoute });
