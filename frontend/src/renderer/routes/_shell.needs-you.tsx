import { createFileRoute, Navigate } from "@tanstack/react-router";
import { NeedsYouPage } from "../components/shell/NeedsYouPage";
import { shellEnabled } from "../lib/shell/shell-flag";

export const Route = createFileRoute("/_shell/needs-you")({
	component: NeedsYouRoute,
});

function NeedsYouRoute() {
	if (!shellEnabled()) return <Navigate to="/" replace />;
	return <NeedsYouPage />;
}
