// Fork addition (Plans). Contract between main process, preload bridge, and
// renderer for the single pop-out Plans window (Pop out, Keep on top, Dock back,
// and relaying Open session / Board / Room / Studio to the main window).

export const PLANS_POP_OUT_CHANNEL = "plans:popOut";
export const PLANS_DOCK_BACK_CHANNEL = "plans:dockBack";
export const PLANS_FOCUS_CHANNEL = "plans:focus";
export const PLANS_SET_KEEP_ON_TOP_CHANNEL = "plans:setKeepOnTop";
export const PLANS_STATE_CHANNEL = "plans:state";
export const PLANS_CHANGED_CHANNEL = "plans:changed";
export const PLANS_DOCKED_BACK_CHANNEL = "plans:dockedBack";
export const PLANS_OPEN_TARGET_CHANNEL = "plans:openTarget";
export const PLANS_SHOW_TARGET_CHANNEL = "plans:showTarget";

export type PlansNavTarget =
	| { kind: "session"; projectId: string; sessionId: string }
	| { kind: "board"; projectId: string }
	| { kind: "room"; projectId: string; jobId: string }
	| { kind: "studio"; projectId: string };

export interface PlansWindowState {
	open: boolean;
	planId: string | null;
	keepOnTop: boolean;
}

export const NO_PLANS_WINDOW: PlansWindowState = { open: false, planId: null, keepOnTop: false };

export interface AoPlansBridge {
	popOut(planId?: string): Promise<void>;
	dockBack(planId?: string): Promise<void>;
	focus(): Promise<void>;
	setKeepOnTop(on: boolean): Promise<void>;
	state(): Promise<PlansWindowState>;
	onChange(listener: (state: PlansWindowState) => void): () => void;
	onDockedBack(listener: (planId: string | null) => void): () => void;
	openTarget(target: PlansNavTarget): Promise<void>;
	onShowTarget(listener: (target: PlansNavTarget) => void): () => void;
}

export const PLANS_WINDOW_PAGE = "plans.html";

export function plansWindowHash(planId?: string): string {
	return planId ? `#/plans/${encodeURIComponent(planId)}` : "#/plans";
}

export function planIdFromHash(hash: string): string | undefined {
	const match = /^#\/plans\/([^/]+)$/.exec(hash);
	if (!match) return undefined;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return undefined;
	}
}
