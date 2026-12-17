// Fork addition (Shell). Routes openArchive requests to the full-page Archive
// view when the fork shell is active, preserving upstream modal behavior when off.

import { shellEnabled } from "./shell-flag";

export type ArchiveRouteRequest = {
	projectId?: string;
	hostId?: string;
	query?: string;
};

type ArchiveNavigator = (projectId?: string) => void;

let registeredNavigator: ArchiveNavigator | null = null;
let pendingArchiveQuery: string | undefined;

export function buildArchiveRouteHash(projectId?: string): string {
	return projectId ? `#/archive?project=${encodeURIComponent(projectId)}` : "#/archive";
}

export function registerShellArchiveNavigator(navigator: ArchiveNavigator): () => void {
	registeredNavigator = navigator;
	return () => {
		if (registeredNavigator === navigator) registeredNavigator = null;
	};
}

export function takePendingArchiveQuery(): string | undefined {
	const value = pendingArchiveQuery;
	pendingArchiveQuery = undefined;
	return value;
}

export function routeShellArchive(request: ArchiveRouteRequest): boolean {
	if (!shellEnabled() || request.hostId) return false;
	const projectId = request.projectId || undefined;
	pendingArchiveQuery = request.query?.trim() || undefined;
	if (registeredNavigator) {
		registeredNavigator(projectId);
		return true;
	}
	if (typeof window !== "undefined") {
		window.location.hash = buildArchiveRouteHash(projectId);
	}
	return true;
}
