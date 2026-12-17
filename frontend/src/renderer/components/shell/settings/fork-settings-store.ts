import { create } from "zustand";
import type { SettingsModal } from "../../../stores/ui-store";
import {
	FORK_SETTINGS_SECTIONS,
	resolveForkSettingsTarget,
	type ForkSettingsSectionId,
	type LabsSubview,
} from "./settings-model";

export interface ForkSettingsFocusRequest {
	section: ForkSettingsSectionId;
	label: string;
	nonce: number;
}

interface ForkSettingsState {
	activeSection: ForkSettingsSectionId;
	labsSubview: LabsSubview | null;
	focusRequest: ForkSettingsFocusRequest | null;
	syncedModal: SettingsModal | null;
	syncFromModal: (modal: SettingsModal | null) => void;
	selectSection: (section: ForkSettingsSectionId, options?: { focus?: string; labsSubview?: LabsSubview | null }) => void;
	stepSection: (direction: -1 | 1) => void;
	openLabsSubview: (subview: LabsSubview | null) => void;
	reset: () => void;
}

let focusNonce = 0;

function nextFocus(section: ForkSettingsSectionId, label: string): ForkSettingsFocusRequest {
	focusNonce += 1;
	return { section, label, nonce: focusNonce };
}

export const useForkSettingsStore = create<ForkSettingsState>((set, get) => ({
	activeSection: "appearance",
	labsSubview: null,
	focusRequest: null,
	syncedModal: null,

	syncFromModal: (modal) => {
		if (modal === null || modal.scope !== "global") {
			if (get().syncedModal !== null) {
				set({
					activeSection: "appearance",
					labsSubview: null,
					focusRequest: null,
					syncedModal: null,
				});
			}
			return;
		}
		if (get().syncedModal === modal) return;
		const resolved = resolveForkSettingsTarget(modal);
		set({
			activeSection: resolved.section,
			labsSubview: resolved.labsSubview ?? null,
			focusRequest: resolved.focusSetting ? nextFocus(resolved.section, resolved.focusSetting) : null,
			syncedModal: modal,
		});
	},

	selectSection: (section, options) => {
		set((state) => ({
			activeSection: section,
			labsSubview: options?.labsSubview !== undefined ? options.labsSubview : section === "labs" ? state.labsSubview : null,
			focusRequest: options?.focus ? nextFocus(section, options.focus) : null,
		}));
	},

	stepSection: (direction) => {
		const { activeSection, selectSection } = get();
		const idx = FORK_SETTINGS_SECTIONS.findIndex((s) => s.id === activeSection);
		const nextIdx = (idx + direction + FORK_SETTINGS_SECTIONS.length) % FORK_SETTINGS_SECTIONS.length;
		const next = FORK_SETTINGS_SECTIONS[nextIdx];
		if (next) selectSection(next.id, { labsSubview: null });
	},

	openLabsSubview: (subview) => {
		set({
			activeSection: "labs",
			labsSubview: subview,
		});
	},

	reset: () =>
		set({
			activeSection: "appearance",
			labsSubview: null,
			focusRequest: null,
			syncedModal: null,
		}),
}));
