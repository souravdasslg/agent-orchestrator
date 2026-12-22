import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";

export function sessionsByIdFrom(workspaces: readonly WorkspaceSummary[]): Map<string, WorkspaceSession> {
	return new Map(workspaces.flatMap((workspace) => (workspace.sessions ?? []).map((session) => [session.id, session] as const)));
}
