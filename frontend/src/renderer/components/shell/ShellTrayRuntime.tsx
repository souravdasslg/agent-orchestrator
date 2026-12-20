// Fork addition (Shell). Tray runtime backed by the unified Needs you selector.

import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import { aoBridge } from "../../lib/bridge";
import { useNavigateToSession } from "../../lib/navigate-to-session";
import {
	decodeCrewTraySessionId,
	decodePlanGateTraySessionId,
	needsYouToTraySessions,
} from "../../lib/shell/needs-you";
import { useNeedsYou } from "../../lib/shell/use-needs-you";

export function ShellTrayRuntime() {
	const { items } = useNeedsYou();
	const sessions = useMemo(() => needsYouToTraySessions(items), [items]);
	const navigate = useNavigate();
	const navigateToSession = useNavigateToSession();

	const lastPushed = useRef<string | null>(null);
	useEffect(() => {
		const serialized = JSON.stringify(sessions);
		if (lastPushed.current === serialized) return;
		lastPushed.current = serialized;
		aoBridge.tray.setAttentionState({ sessions });
	}, [sessions]);

	useEffect(() => {
		return aoBridge.tray.onOpenSession((target) => {
			const planGate = decodePlanGateTraySessionId(target.sessionId);
			if (planGate) {
				void navigate({
					to: "/plans",
					search: { plan: planGate.planId, step: planGate.stepId },
				});
				return;
			}
			const crewJobId = decodeCrewTraySessionId(target.sessionId);
			if (crewJobId) {
				void navigate({
					to: "/projects/$projectId/crew",
					params: { projectId: target.projectId },
					search: { job: crewJobId },
				});
				return;
			}
			navigateToSession(target.projectId, target.sessionId);
		});
	}, [navigate, navigateToSession]);

	return null;
}
