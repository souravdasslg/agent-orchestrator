// Fork addition (Plans). Renderer hook and bridge wrapper for the pop-out Plans window.

import { useNavigate } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";
import { NO_PLANS_WINDOW, type AoPlansBridge, type PlansWindowState } from "../../../shared/plans-window";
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

let current: PlansWindowState = NO_PLANS_WINDOW;
const listeners = new Set<() => void>();
let stopListening: (() => void) | undefined;

function publish(next: PlansWindowState) {
	current = next;
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	const bridge = plansBridge();
	if (bridge && !stopListening) {
		let changed = false;
		stopListening = bridge.onChange((next) => {
			changed = true;
			publish(next);
		});
		void bridge.state().then(
			(next) => {
				if (!changed) publish(next);
			},
			() => undefined,
		);
	}
	return () => {
		listeners.delete(listener);
		if (listeners.size > 0) return;
		stopListening?.();
		stopListening = undefined;
		current = NO_PLANS_WINDOW;
	};
}

export function usePlansWindow(): PlansWindowState {
	return useSyncExternalStore(subscribe, () => current, () => NO_PLANS_WINDOW);
}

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
