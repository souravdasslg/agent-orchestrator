// Fork addition (Crew). The crew client of the desktop app: a project's crew
// and its agent files come from the daemon. Jobs and the room aren't served
// yet, so those calls refuse; no screen makes them while the room is
// preview-only (crewUiEnabled).
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import type { components } from "../../../api/schema";
import type { CrewMember } from "../../types/crew";
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import type { CrewClient } from "./crew-client";

type DaemonMember = components["schemas"]["ControllersCrewMemberView"];
type DaemonMemberInput = components["schemas"]["ControllersCrewMemberInput"];

/** A member as the screens read it; its place in the daemon's list is its position. */
export function memberFromDaemon(projectId: string, member: DaemonMember, position: number): CrewMember {
	return { ...member, projectId, position };
}

/** What the daemon takes for a member: never builtIn, which the daemon decides, and no empty optional fields. */
export function memberToDaemon(member: CrewMember): DaemonMemberInput {
	const { id, role, name, look, description, instructions, callWhen, access, harness, model, importedFrom } = member;
	return {
		id, role, name, look, description, instructions, callWhen, access,
		...(harness ? { harness } : {}),
		...(model ? { model } : {}),
		...(importedFrom ? { importedFrom } : {}),
	};
}

function notServed(): Promise<never> {
	return Promise.reject(new AoError("CREW_JOBS_NOT_SERVED", "Crew jobs and the room aren't served by the daemon yet"));
}

export const daemonCrewClient: CrewClient = {
	async listMembers(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return data.members.map((member, position) => memberFromDaemon(projectId, member, position));
	},
	async saveMembers(projectId, members) {
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/crew", {
			params: { path: { id: projectId } },
			body: { members: members.map(memberToDaemon) },
		});
		if (error || !data) throw apiErrorException(error);
		return data.members.map((member, position) => memberFromDaemon(projectId, member, position));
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
