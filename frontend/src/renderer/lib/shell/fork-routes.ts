import type { ProjectTabShortcutId } from "../../../shared/fork-shortcuts";
import type { MapTab } from "../../components/map/MapShell";
import type { NavigateTarget } from "../command-palette";

export type ForkNavigateTarget =
	| { to: "/needs-you" }
	| { to: "/plans"; search?: { plan?: string; project?: string } }
	| { to: "/pull-requests" }
	| { to: "/team" }
	| { to: "/archive"; search?: { project?: string } }
	| { to: "/search"; search?: { q?: string } }
	| { to: "/projects/$projectId/map"; params: { projectId: string }; search?: { tab?: MapTab; job?: string } }
	| { to: "/projects/$projectId/studio"; params: { projectId: string } }
	| { to: "/projects/$projectId/crew"; params: { projectId: string }; search?: { job?: string } }
	| { to: "/projects/$projectId/crew/manage"; params: { projectId: string } }
	| { to: "/projects/$projectId/specs"; params: { projectId: string }; search?: { view?: "files" | "graph" } };

export type SearchRouteParams = {
	q?: string;
};

export type ArchiveRouteParams = {
	project?: string;
};

export function validateSearchRouteParams(search: Record<string, unknown>): SearchRouteParams {
	return {
		q: typeof search.q === "string" && search.q.length > 0 ? search.q : undefined,
	};
}

export function validateArchiveRouteParams(search: Record<string, unknown>): ArchiveRouteParams {
	return {
		project: typeof search.project === "string" && search.project.length > 0 ? search.project : undefined,
	};
}

const FORK_NAVIGATE_PATH_MAP: Record<ForkNavigateTarget["to"], true> = {
	"/needs-you": true,
	"/plans": true,
	"/pull-requests": true,
	"/team": true,
	"/archive": true,
	"/search": true,
	"/projects/$projectId/map": true,
	"/projects/$projectId/studio": true,
	"/projects/$projectId/crew": true,
	"/projects/$projectId/crew/manage": true,
	"/projects/$projectId/specs": true,
};

export function isForkNavigateTarget(target: NavigateTarget): target is ForkNavigateTarget {
	return Object.hasOwn(FORK_NAVIGATE_PATH_MAP, target.to);
}

export function projectTabNavigateTarget(tab: ProjectTabShortcutId, projectId: string): NavigateTarget {
	switch (tab) {
		case "project-tab-board":
			return { to: "/projects/$projectId", params: { projectId } };
		case "project-tab-map":
			return { to: "/projects/$projectId/map", params: { projectId } };
		case "project-tab-studio":
			return { to: "/projects/$projectId/studio", params: { projectId } };
		case "project-tab-crew":
			return { to: "/projects/$projectId/crew/manage", params: { projectId } };
		case "project-tab-specs":
			return { to: "/projects/$projectId/specs", params: { projectId } };
		case "project-tab-settings":
			return { to: "/projects/$projectId/settings", params: { projectId } };
	}
}
