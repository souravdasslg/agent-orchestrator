// Fork addition (Map). Main-window listener for Map pop-out window requests (dock back, open crew room).
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { whenCrew } from "../crew/crew-scope";
import { showCrewRoom } from "../studio/studio-routes";
import { mapBridge } from "./map-window";

type Navigate = ReturnType<typeof useNavigate>;

export function showMap(navigate: Navigate, projectId: string) {
	void navigate({ to: "/projects/$projectId/map", params: { projectId } });
}

function useMapWindowRequestsLive(): void {
	const navigate = useNavigate();
	useEffect(() => {
		const bridge = mapBridge();
		if (!bridge) return;
		const stopDocked = bridge.onDockedBack((projectId) => showMap(navigate, projectId));
		const stopRooms = bridge.onShowRoom(({ projectId, jobId }) => showCrewRoom(navigate, projectId, jobId));
		return () => {
			stopDocked();
			stopRooms();
		};
	}, [navigate]);
}

export const useMapWindowRequests: typeof useMapWindowRequestsLive = whenCrew(useMapWindowRequestsLive, () => undefined);
