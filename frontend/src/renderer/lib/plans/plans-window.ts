// Fork addition (Plans). Renderer hook and bridge wrapper for the pop-out Plans window.

import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { NO_PLANS_WINDOW, type AoPlansBridge, type PlansNavTarget, type PlansWindowState } from "../../../shared/plans-window";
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

/** Routes the main shell to any Plans navigation target (session, board, room, or studio). */
export function showPlansTarget(navigate: ReturnType<typeof useNavigate>, target: PlansNavTarget): void {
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
}

/** Mounted once in the main window shell to handle Dock back and Open session/room/board/studio requests from the Plans window. */
export function usePlansWindowRequests(): void {
	const navigate = useNavigate();
	const router = useRouter({ warn: false });

	useEffect(() => {
		if (!plansEnabled()) return;
		const bridge = plansBridge();
		if (!bridge) return;

		const stopDocked = bridge.onDockedBack((planId) => {
			const replace = router?.state.location.pathname === "/plans";
			void navigate({ to: "/plans", search: planId ? { plan: planId } : {}, replace });
		});
		const stopTarget = bridge.onShowTarget((target) => showPlansTarget(navigate, target));
		return () => {
			stopDocked();
			stopTarget();
		};
	}, [navigate, router]);
}
