// Fork addition (Plans). Renderer hook and bridge wrapper for the pop-out Plans window.

import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { NO_PLANS_WINDOW, type AoPlansBridge, type PlansWindowState } from "../../../shared/plans-window";
import { createPopOutWindowHook } from "../popout-window";
import { showCrewRoom, showSession, showStudio } from "../studio/studio-routes";
import { plansEnabled } from "./plans-flag";

declare global {
	interface Window {
		aoPlans?: AoPlansBridge;
	}
}

export function plansBridge(): AoPlansBridge | undefined {
	return typeof window === "undefined" ? undefined : window.aoPlans;
}

export const usePlansWindow: () => PlansWindowState = createPopOutWindowHook(plansBridge, NO_PLANS_WINDOW);

/** Mounted once in the main window shell to handle Dock back and Open session/room/board/studio requests from the Plans window. */
export function usePlansWindowRequests(): void {
	const navigate = useNavigate();

	useEffect(() => {
		if (!plansEnabled()) return;
		const bridge = plansBridge();
		if (!bridge) return;

		const stopDocked = bridge.onDockedBack((planId) => {
			void navigate({ to: "/plans", search: planId ? { plan: planId } : {} });
		});
		const stopTarget = bridge.onShowTarget((target) => {
			switch (target.kind) {
				case "session":
					showSession(navigate, target.projectId, target.sessionId);
					break;
				case "board":
					void navigate({ to: "/projects/$projectId", params: { projectId: target.projectId } });
					break;
				case "room":
					showCrewRoom(navigate, target.projectId, target.jobId);
					break;
				case "studio":
					showStudio(navigate, target.projectId);
					break;
			}
		});
		return () => {
			stopDocked();
			stopTarget();
		};
	}, [navigate]);
}
