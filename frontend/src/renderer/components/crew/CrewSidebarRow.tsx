// Fork addition (Crew). Upstream sidebar hook (shell off): renders each crew job
// as an expandable tree row via CrewJobRows instead of the old single "Crew"
// line, and provides a one-line seat-session filter for Sidebar's session list.
import { useMemo, type ReactNode } from "react";
import { useCrewJobs, useCrewMembers } from "../../hooks/useCrew";
import { crewAvailable, whenCrew } from "../../lib/crew/crew-scope";
import { partitionSidebarCrewJobs, withoutCrewSeatSessions } from "../../lib/shell/crew-sidebar";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { CrewJobRows } from "./CrewJobRows";

function useCrewSidebarRowLive(workspace: WorkspaceSummary, _tree: boolean): ReactNode {
	const enabled = crewAvailable(workspace);
	const jobs = useCrewJobs(workspace.id, enabled).data;
	const { openJobs, closedJobs } = useMemo(() => partitionSidebarCrewJobs(jobs ?? []), [jobs]);
	const orderedJobs = useMemo(() => [...openJobs, ...closedJobs], [openJobs, closedJobs]);
	const members = useCrewMembers(workspace.id, enabled && orderedJobs.length > 0).data ?? [];
	const sessionsById = useMemo(() => {
		const map = new Map<string, WorkspaceSession>();
		for (const s of workspace.sessions ?? []) map.set(s.id, s);
		return map;
	}, [workspace.sessions]);

	if (!enabled || orderedJobs.length === 0) return null;
	return (
		<div className="pt-1" data-crew-job-list={workspace.id}>
			<CrewJobRows
				jobs={orderedJobs}
				members={members}
				sessionsById={sessionsById}
				firstOpenJobId={openJobs[0]?.id}
			/>
		</div>
	);
}

/** Expandable crew job rows under a project in the upstream sidebar, or null when crews are off or no jobs exist. */
export const useCrewSidebarRow: typeof useCrewSidebarRowLive = whenCrew(useCrewSidebarRowLive, () => null);

function useWithoutCrewSeatsLive(
	workspace: WorkspaceSummary,
	sessions: WorkspaceSession[],
): WorkspaceSession[] {
	const enabled = crewAvailable(workspace);
	const jobs = useCrewJobs(workspace.id, enabled).data;
	return useMemo(
		() => (enabled && jobs && jobs.length > 0 ? withoutCrewSeatSessions(sessions, jobs) : sessions),
		[enabled, jobs, sessions],
	);
}

/** Removes crew seat sessions from upstream Sidebar's flat session list (pass-through when crew is off). */
export const useWithoutCrewSeats: typeof useWithoutCrewSeatsLive = whenCrew(
	useWithoutCrewSeatsLive,
	(_workspace, sessions) => sessions,
);
