// Fork addition (Shell). Which project tab a pathname shows, if any.
import type { ProjectTabId } from "./project-tabs";

export function projectTabFromPathname(pathname: string): { projectId: string; tab: ProjectTabId } | null {
	const trimmed = pathname.replace(/\/+$/, "");
	const match = /^\/projects\/([^/]+)(?:\/(.+))?$/.exec(trimmed);
	if (!match) return null;
	const projectId = decodeURIComponent(match[1]!);
	const rest = match[2];
	if (!rest) return { projectId, tab: "board" };
	if (rest === "map") return { projectId, tab: "map" };
	if (rest === "studio") return { projectId, tab: "studio" };
	if (rest === "crew/manage") return { projectId, tab: "crew" };
	if (rest === "specs") return { projectId, tab: "specs" };
	if (rest === "settings") return { projectId, tab: "settings" };
	return null;
}
