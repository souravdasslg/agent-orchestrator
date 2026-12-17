import { createFileRoute } from "@tanstack/react-router";
import { AutomationsView } from "../components/AutomationsView";
import { ShellAutomationsPage } from "../components/shell/ShellAutomationsPage"; // Fork addition (Shell)
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)

function AutomationsRoute() { // Fork addition (Shell)
	return shellEnabled() ? <ShellAutomationsPage /> : <AutomationsView />;
}

export const Route = createFileRoute("/_shell/automations")({ component: AutomationsRoute });
