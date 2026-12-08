// Fork addition (Crew). The crew client of the desktop app: a project's crew
// and its agent files come from the daemon. It runs no jobs yet, so the
// screens for jobs and the room don't show.
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import type { CrewClient } from "./crew-client";

export const daemonCrewClient: CrewClient = {
	async listMembers(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return data.members;
	},
	async saveMembers(projectId, members) {
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/crew", { params: { path: { id: projectId } }, body: { members } });
		if (error || !data) throw apiErrorException(error);
		return data.members;
	},
	async listAgentFiles(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/importable", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return data.files;
	},
	async importMember(projectId, path, look) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/import", { params: { path: { id: projectId } }, body: { path, look } });
		if (error || !data) throw apiErrorException(error);
		return data.members;
	},
};
