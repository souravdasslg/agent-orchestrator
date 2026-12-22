// Fork addition (Crew). Supplies the Crew inspector tab and resolved seat/job
// info inside a crew member's own SessionView by resolving
// GET /api/v1/sessions/{sessionId}/crew-seat.
// Returns undefined for non-crew sessions so the Crew tab stays hidden there.
import { skipToken, useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { crewQueryRoot, useCrewJobs, useCrewMembers } from "../../hooks/useCrew";
import { useCrewClient } from "../../lib/crew/crew-client";
import { whenCrew } from "../../lib/crew/crew-scope";
import type { CrewJob, CrewMember, CrewSeat } from "../../types/crew";
import { useCrewLiveContext } from "./CrewLiveContext";
import { CrewPanel } from "./CrewPanel";

export interface CrewSessionInfo {
	projectId: string;
	job: CrewJob;
	seat: CrewSeat;
	member: CrewMember;
	members: CrewMember[];
}

function useCrewSessionInfoLive(sessionId: string | undefined): CrewSessionInfo | undefined {
	const client = useCrewClient();
	const lookup = client.jobs?.getSessionSeat;
	const seatLookup = useQuery({
		queryKey: [...crewQueryRoot, "session-seat", sessionId ?? ""] as const,
		queryFn: sessionId && lookup ? () => lookup(sessionId) : skipToken,
		staleTime: 30_000,
		retry: false,
	});
	const projectId = seatLookup.data?.projectId ?? "";
	const jobId = seatLookup.data?.jobId ?? "";
	const memberId = seatLookup.data?.memberId ?? "";
	const enabled = Boolean(projectId && jobId);
	const jobs = useCrewJobs(projectId, enabled);
	const members = useCrewMembers(projectId, enabled);

	return useMemo(() => {
		if (!enabled) return undefined;
		const job = jobs.data?.find((item) => item.id === jobId);
		const crew = members.data;
		if (!job || !crew) return undefined;
		const seat = job.seats.find((s) => s.memberId === memberId);
		const member = crew.find((m) => m.id === memberId);
		if (!seat || !member) return undefined;
		return { projectId, job, seat, member, members: crew };
	}, [enabled, jobId, jobs.data, memberId, members.data, projectId]);
}

export const useCrewSessionInfo: typeof useCrewSessionInfoLive = whenCrew(useCrewSessionInfoLive, () => undefined);

const InCrewChatContext = createContext(false);

export function CrewChatProvider({ sessionId, children }: { sessionId: string | undefined; children: ReactNode }) {
	const crewLive = useCrewLiveContext();
	const info = useCrewSessionInfo(crewLive ? undefined : sessionId);
	return <InCrewChatContext.Provider value={Boolean(crewLive ?? info)}>{children}</InCrewChatContext.Provider>;
}

export function useInCrewChat(): boolean {
	return useContext(InCrewChatContext);
}

function useSessionCrewViewLive(sessionId: string | undefined): ReactNode | undefined {
	const info = useCrewSessionInfoLive(sessionId);
	return useMemo(() => (info ? <CrewPanel job={info.job} members={info.members} /> : undefined), [info]);
}

export const useSessionCrewView: typeof useSessionCrewViewLive = whenCrew(useSessionCrewViewLive, () => undefined);
