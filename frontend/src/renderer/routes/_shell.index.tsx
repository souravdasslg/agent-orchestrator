import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "../components/HomePage";
import { HomeStart } from "../components/shell/HomeStart"; // Fork addition (Shell)
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)

export const Route = createFileRoute("/_shell/")({
	component: shellEnabled() ? HomeStart : HomePage,
});
