// Fork addition (Crew). Where the Studio's actions lead in the main window, and
// the main window's side of the Studio window: docking back shows that
// project's Studio here; the window's Open the room and Start a job open here.
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { sendNextToCrew } from "../../components/crew/CrewStart";
import { useUiStore } from "../../stores/ui-store";
import { whenCrew } from "../crew/crew-scope";
import { studioBridge } from "./studio-window";

type Navigate = ReturnType<typeof useNavigate>;

export function showStudio(navigate: Navigate, projectId: string) {
	void navigate({ to: "/projects/$projectId/studio", params: { projectId } });
}

/** The job's crew room; with no job, the project's newest. */
export function showCrewRoom(navigate: Navigate, projectId: string, jobId?: string) {
	void navigate({ to: "/projects/$projectId/crew", params: { projectId }, search: jobId ? { job: jobId } : {} });
}

/** The start screen with Crew on. */
export function startCrewJob(projectId: string) {
	sendNextToCrew();
	useUiStore.getState().requestNewTask(projectId);
}

function useStudioWindowRequestsLive(): void {
	const navigate = useNavigate();
	useEffect(() => {
		const bridge = studioBridge();
		if (!bridge) return;
		const stopDocked = bridge.onDockedBack((projectId) => showStudio(navigate, projectId));
		const stopRooms = bridge.onShowRoom(({ projectId, jobId, start }) => {
			if (start) startCrewJob(projectId);
			else showCrewRoom(navigate, projectId, jobId);
		});
		return () => {
			stopDocked();
			stopRooms();
		};
	}, [navigate]);
}

/** The main window's side of the Studio window; nothing while crews are off. */
export const useStudioWindowRequests: typeof useStudioWindowRequestsLive = whenCrew(useStudioWindowRequestsLive, () => undefined);
