// Fork addition (Crew). How much the crew has changed in its checkout: the
// Files tab's own list, added up.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { isChangedWorkspaceFile, sessionWorkspaceFilesQueryOptions, type WorkspaceFilesResponse } from "../../hooks/useSessionWorkspaceFiles";
import { subscribeWorkspaceFileChanges } from "../../lib/workspace-file-events";

export interface SessionChanges {
	files: number;
	additions: number;
	deletions: number;
}

function addUp({ files }: WorkspaceFilesResponse): SessionChanges {
	const changed = files.filter(isChangedWorkspaceFile);
	return {
		files: changed.length,
		additions: changed.reduce((total, file) => total + (file.additions ?? 0), 0),
		deletions: changed.reduce((total, file) => total + (file.deletions ?? 0), 0),
	};
}

export function useSessionChanges(sessionId: string | undefined): SessionChanges | undefined {
	const queryClient = useQueryClient();
	useEffect(() => (sessionId ? subscribeWorkspaceFileChanges(sessionId, queryClient) : undefined), [queryClient, sessionId]);
	return useQuery({ ...sessionWorkspaceFilesQueryOptions(sessionId ?? ""), enabled: Boolean(sessionId), refetchInterval: false, select: addUp }).data;
}
