import { createFileRoute } from "@tanstack/react-router";
import { ArtifactsView } from "../components/ArtifactsView";
import { ShellArtifactsPage } from "../components/shell/ShellArtifactsPage"; // Fork addition (Shell)
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)

function ArtifactsRoute() { // Fork addition (Shell)
	return shellEnabled() ? <ShellArtifactsPage /> : <ArtifactsView />;
}

export const Route = createFileRoute("/_shell/artifacts")({ component: ArtifactsRoute });
