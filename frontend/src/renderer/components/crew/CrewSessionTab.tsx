// Fork addition (Crew). Supplies the Crew inspector tab inside a crew member's
// own SessionView by resolving GET /api/v1/sessions/{sessionId}/crew-seat.
// Returns undefined for non-crew sessions so the Crew tab stays hidden there.
import { skipToken, useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { crewQueryRoot, useCrewJobs, useCrewMembers } from "../../hooks/useCrew";
import { useCrewClient } from "../../lib/crew/crew-client";
import { whenCrew } from "../../lib/crew/crew-scope";
import { CrewPanel } from "./CrewPanel";

function useSessionCrewViewLive(sessionId: string | undefined): ReactNode | undefined {
	const client = useCrewClient();
	const lookup = client.jobs?.getSessionSeat;
	const seat = useQuery({
		queryKey: [...crewQueryRoot, "session-seat", sessionId ?? ""] as const,
		queryFn: sessionId && lookup ? () => lookup(sessionId) : skipToken,
		staleTime: 30_000,
		retry: false,
	});
	const projectId = seat.data?.projectId ?? "";
	const jobId = seat.data?.jobId ?? "";
	const enabled = Boolean(projectId && jobId);
	const jobs = useCrewJobs(projectId, enabled);
	const members = useCrewMembers(projectId, enabled);

	return useMemo(() => {
		if (!enabled) return undefined;
		const job = jobs.data?.find((item) => item.id === jobId);
		const crew = members.data;
		if (!job || !crew) return undefined;
		return <CrewPanel job={job} members={crew} />;
	}, [enabled, jobId, jobs.data, members.data]);
}

export const useSessionCrewView: typeof useSessionCrewViewLive = whenCrew(useSessionCrewViewLive, () => undefined);
