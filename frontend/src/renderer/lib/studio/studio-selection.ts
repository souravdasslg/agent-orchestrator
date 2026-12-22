// Fork addition (Crew). Selection, locate-highlight, and answer-popover state
// for the Studio workspace.

import { create } from "zustand";

export type StudioSelection =
	| { kind: "member"; memberId: string; jobId?: string }
	| { kind: "job"; jobId: string };

export interface StudioPopoverTarget {
	memberId: string;
	jobId?: string;
}

interface StudioSelectionState {
	selection: StudioSelection | null;
	locatedMemberId: string | null;
	popover: StudioPopoverTarget | null;
	select: (next: StudioSelection | null) => void;
	clearSelection: () => void;
	setLocated: (memberId: string | null) => void;
	openPopover: (target: StudioPopoverTarget | null) => void;
	reset: () => void;
}

function sameSelection(a: StudioSelection | null, b: StudioSelection | null): boolean {
	if (!a || !b || a.kind !== b.kind) return false;
	if (a.kind === "member" && b.kind === "member") {
		return a.memberId === b.memberId && a.jobId === b.jobId;
	}
	return a.jobId === b.jobId;
}

export const useStudioSelectionStore = create<StudioSelectionState>((set) => ({
	selection: null,
	locatedMemberId: null,
	popover: null,
	select: (next) =>
		set((state) => ({
			selection: next && sameSelection(state.selection, next) ? null : next,
			popover: null,
		})),
	clearSelection: () => set({ selection: null }),
	setLocated: (memberId) => set({ locatedMemberId: memberId }),
	openPopover: (target) => set({ popover: target }),
	reset: () => set({ selection: null, locatedMemberId: null, popover: null }),
}));
