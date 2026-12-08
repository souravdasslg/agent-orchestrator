// Fork addition (Crew). The crew client of the desktop app: a project's crew
// and its agent files come from the daemon. It doesn't run jobs or the room
// yet (servesJobs), so no screen asks it to, and those calls refuse.
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import type { components } from "../../../api/schema";
import type { CrewMember } from "../../types/crew";
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import type { CrewClient } from "./crew-client";

type DaemonMember = components["schemas"]["ControllersCrewMemberView"];

/** The daemon's crew as the screens read it: a member's place in the list is its position. */
function toCrew(projectId: string, members: readonly DaemonMember[]): CrewMember[] {
	return members.map((member, position) => ({ ...member, projectId, position }));
}

/** What the daemon takes for a member: everything but where the screens keep it. */
export function memberToDaemon(member: CrewMember): components["schemas"]["ControllersCrewMemberInput"] {
	const { projectId, position, ...input } = member;
	return input;
}

function notServed(): Promise<never> {
	return Promise.reject(new AoError("CREW_JOBS_NOT_SERVED", "Crew jobs and the room aren't served by the daemon yet"));
}

export const daemonCrewClient: CrewClient = {
	servesJobs: false,
	async listMembers(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return toCrew(projectId, data.members);
	},
	async saveMembers(projectId, members) {
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/crew", {
			params: { path: { id: projectId } },
			body: { members: members.map(memberToDaemon) },
		});
		if (error || !data) throw apiErrorException(error);
		return toCrew(projectId, data.members);
	},
	async listAgentFiles(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/importable", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return data.files;
	},
	status: notServed,
	listJobs: notServed,
	getRoom: notServed,
	createJob: notServed,
	approvePlan: notServed,
	post: notServed,
};
