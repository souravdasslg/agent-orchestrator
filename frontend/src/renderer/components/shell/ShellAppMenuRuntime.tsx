// Fork addition (Shell). Always-mounted desktop menu bar availability and
// action runtime for global Builder HQ commands (Settings, New project, Go to
// Home / Needs you / Plans, and Next session needing you).

import {
	useForkMenuAction,
	useForkMenuAvailable,
} from "../../lib/shell/fork-menu-commands";

export interface ShellAppMenuRuntimeProps {
	needsYouCount: number;
	plansOn: boolean;
	onNewProject: () => void;
}

export function ShellAppMenuRuntime({
	needsYouCount,
	plansOn,
	onNewProject,
}: ShellAppMenuRuntimeProps) {
	useForkMenuAvailable("open-settings", true);
	useForkMenuAvailable("new-project", true);
	useForkMenuAvailable("go-home", true);
	useForkMenuAvailable("go-needs-you", true);
	useForkMenuAvailable("go-plans", plansOn);
	useForkMenuAvailable("next-attention-session", needsYouCount > 0);
	useForkMenuAction("new-project", onNewProject);
	return null;
}
