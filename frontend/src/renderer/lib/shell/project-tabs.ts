import type { ProjectTabShortcutId } from "../../../shared/fork-shortcuts";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import type { NavigateTarget } from "../command-palette";
import { crewEnabled } from "../crew/crew-flag";
import { readCrewPref, writeCrewPref } from "../crew/crew-prefs";
import { crewAvailable, type CrewProjectFields } from "../crew/crew-scope";
import { projectTabNavigateTarget } from "./fork-routes";
import { needsYouForProject, visibleProjectSessions } from "./needs-you";
import { projectCounts } from "./rollups";

export type ProjectTabId = "board" | "map" | "studio" | "crew" | "settings";

export const PROJECT_TAB_IDS: readonly ProjectTabId[] = ["board", "map", "studio", "crew", "settings"];

const LAST_TAB_STORAGE_KEY = "ao.project.last-tab";

const TAB_TO_SHORTCUT: Record<ProjectTabId, ProjectTabShortcutId> = {
	board: "project-tab-board",
	map: "project-tab-map",
	studio: "project-tab-studio",
	crew: "project-tab-crew",
	settings: "project-tab-settings",
};

const VALID_TAB_IDS: ReadonlySet<string> = new Set(PROJECT_TAB_IDS);

type PrefStore = Pick<Storage, "getItem" | "setItem">;

export function isProjectTabId(value: unknown): value is ProjectTabId {
	return typeof value === "string" && VALID_TAB_IDS.has(value);
}

export function projectTabShortcutId(tab: ProjectTabId): ProjectTabShortcutId {
	return TAB_TO_SHORTCUT[tab];
}

export function projectTabRoute(tab: ProjectTabId, projectId: string): NavigateTarget {
	return projectTabNavigateTarget(TAB_TO_SHORTCUT[tab], projectId);
}

export function availableProjectTabs(
	workspace: CrewProjectFields | undefined,
	options?: { crewOn?: boolean; studioAvailable?: boolean },
): ProjectTabId[] {
	const crewOn = options?.crewOn ?? crewEnabled();
	const canCrew = crewOn && crewAvailable(workspace);
	const tabs: ProjectTabId[] = ["board"];
	if (canCrew) {
		tabs.push("map");
		if (options?.studioAvailable ?? true) {
			tabs.push("studio");
		}
		tabs.push("crew");
	}
	tabs.push("settings");
	return tabs;
}

function readLastTabMap(store?: PrefStore | null): Record<string, ProjectTabId> {
	const raw = readCrewPref(LAST_TAB_STORAGE_KEY, store);
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const result: Record<string, ProjectTabId> = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (isProjectTabId(value)) result[key] = value;
		}
		return result;
	} catch {
		return {};
	}
}

export function readLastProjectTab(projectId: string, store?: PrefStore | null): ProjectTabId {
	if (!projectId) return "board";
	return readLastTabMap(store)[projectId] ?? "board";
}

export function writeLastProjectTab(projectId: string, tab: ProjectTabId, store?: PrefStore | null): void {
	if (!projectId || !isProjectTabId(tab)) return;
	const map = readLastTabMap(store);
	if (map[projectId] === tab) return;
	map[projectId] = tab;
	writeCrewPref(LAST_TAB_STORAGE_KEY, JSON.stringify(map), store);
}

export function resolveLastProjectTab(
	projectId: string,
	available: readonly ProjectTabId[],
	store?: PrefStore | null,
): ProjectTabId {
	const saved = readLastProjectTab(projectId, store);
	return available.includes(saved) ? saved : "board";
}

export function lastProjectTabTarget(
	projectId: string,
	available: readonly ProjectTabId[],
	store?: PrefStore | null,
): NavigateTarget {
	return projectTabRoute(resolveLastProjectTab(projectId, available, store), projectId);
}

export interface ProjectHeaderCounts {
	sessions: number;
	running: number;
	needsYou: number;
}

export function projectHeaderCounts(
	workspace: WorkspaceSummary | undefined,
	crewJobs: readonly CrewJob[] = [],
): ProjectHeaderCounts {
	if (!workspace) {
		return { sessions: 0, running: 0, needsYou: 0 };
	}
	const sessions = visibleProjectSessions(workspace).length;
	const { working } = projectCounts(workspace, crewJobs);
	const crewJobsByProject = crewJobs.length > 0 ? { [workspace.id]: crewJobs } : undefined;
	const needsYou = needsYouForProject([workspace], workspace.id, crewJobsByProject).length;
	return { sessions, running: working, needsYou };
}
