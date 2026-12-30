// Fork addition (Shell). Coordinates routing openProjectSettings() calls to the
// Project Settings tab (or Crew tab when section is "crew") when the shell flag
// is active, plus cross-tab sub-section handoff between Crew > Rules and
// Settings > Agents.

import { shellEnabled } from "./shell-flag";

export type ProjectSettingsTabSection = "general" | "agents" | "scripts" | "environment" | "team";
export type CrewManageSubTab = "members" | "rules" | "context" | "memory";

export type ProjectSettingsNavigateTarget =
	| { to: "/projects/$projectId/settings"; params: { projectId: string } }
	| { to: "/projects/$projectId/crew/manage"; params: { projectId: string } };

export type ProjectSettingsNavigator = (target: ProjectSettingsNavigateTarget) => void;

type OpenProjectSettingsOptions =
	| string
	| { section?: string; cloudOrgId?: string; hostId?: string }
	| undefined;

interface PendingChannel<T> {
	request: (projectId: string, value: T) => void;
	consume: (projectId: string) => T | undefined;
	subscribe: (projectId: string, listener: (value: T) => void) => () => void;
	clear: () => void;
}

function createPendingChannel<T>(): PendingChannel<T> {
	const pending = new Map<string, T>();
	const listeners = new Map<string, Set<(value: T) => void>>();
	return {
		request(projectId, value) {
			pending.set(projectId, value);
			const set = listeners.get(projectId);
			if (set) {
				for (const listener of set) listener(value);
			}
		},
		consume(projectId) {
			const value = pending.get(projectId);
			if (value !== undefined) pending.delete(projectId);
			return value;
		},
		subscribe(projectId, listener) {
			let set = listeners.get(projectId);
			if (!set) {
				set = new Set();
				listeners.set(projectId, set);
			}
			set.add(listener);
			return () => {
				set?.delete(listener);
				if (set && set.size === 0) listeners.delete(projectId);
			};
		},
		clear() {
			pending.clear();
			listeners.clear();
		},
	};
}

let registeredNavigator: ProjectSettingsNavigator | null = null;
const sectionChannel = createPendingChannel<ProjectSettingsTabSection>();
const crewTabChannel = createPendingChannel<CrewManageSubTab>();

export function normalizeProjectSettingsSection(section?: string): ProjectSettingsTabSection {
	if (section === "agents" || section === "instructions") return "agents";
	if (section === "scripts") return "scripts";
	if (section === "environment") return "environment";
	if (section === "team") return "team";
	return "general";
}

export function registerProjectSettingsNavigator(navigator: ProjectSettingsNavigator): () => void {
	registeredNavigator = navigator;
	return () => {
		if (registeredNavigator === navigator) registeredNavigator = null;
	};
}

export const requestProjectSettingsSection = sectionChannel.request;
export const consumeProjectSettingsSection = sectionChannel.consume;
export const subscribeProjectSettingsSection = sectionChannel.subscribe;

export const requestCrewManageTab = crewTabChannel.request;
export const consumeCrewManageTab = crewTabChannel.consume;
export const subscribeCrewManageTab = crewTabChannel.subscribe;

function navigateTarget(target: ProjectSettingsNavigateTarget): void {
	if (registeredNavigator) {
		registeredNavigator(target);
		return;
	}
	if (typeof window !== "undefined") {
		const encoded = encodeURIComponent(target.params.projectId);
		const path = target.to === "/projects/$projectId/crew/manage"
			? `#/projects/${encoded}/crew/manage`
			: `#/projects/${encoded}/settings`;
		if (window.location.hash !== path) {
			window.location.hash = path;
		}
	}
}

/**
 * Routes openProjectSettings() to the project's Settings tab (or Crew tab when
 * section === "crew") under the shell flag. Returns false when the shell is off
 * or for remote-host projects so the upstream modal handles them unchanged.
 */
export function tryOpenProjectSettingsTab(projectId: string, options?: OpenProjectSettingsOptions): boolean {
	if (!shellEnabled()) return false;
	const hostId = typeof options === "string" ? options : options?.hostId;
	if (hostId && hostId !== "local") return false;
	const rawSection = typeof options === "object" ? options?.section : undefined;
	if (rawSection === "crew") {
		navigateTarget({ to: "/projects/$projectId/crew/manage", params: { projectId } });
		return true;
	}
	requestProjectSettingsSection(projectId, normalizeProjectSettingsSection(rawSection));
	navigateTarget({ to: "/projects/$projectId/settings", params: { projectId } });
	return true;
}

export function resetProjectSettingsNavForTests(): void {
	registeredNavigator = null;
	sectionChannel.clear();
	crewTabChannel.clear();
}
