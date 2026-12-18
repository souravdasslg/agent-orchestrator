// Fork addition (Shell). Remembers the last tab visited on each project page so
// clicking a project row in the sidebar returns to that tab (defaulting to Board).

export const PROJECT_LAST_TAB_KEY = "ao.project.last-tab";

export type ProjectTabId = "board" | "map" | "studio" | "crew" | "specs" | "settings";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const VALID_TABS: ReadonlySet<string> = new Set<ProjectTabId>(["board", "map", "studio", "crew", "specs", "settings"]);

function defaultStorage(): StorageLike | undefined {
	try {
		return typeof window !== "undefined" ? window.localStorage : undefined;
	} catch {
		return undefined;
	}
}

function readTabMap(storage: StorageLike | undefined): Record<string, ProjectTabId> {
	if (!storage) return {};
	try {
		const raw = storage.getItem(PROJECT_LAST_TAB_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
		const out: Record<string, ProjectTabId> = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (typeof value === "string" && VALID_TABS.has(value)) {
				out[key] = value as ProjectTabId;
			}
		}
		return out;
	} catch {
		return {};
	}
}

export function readLastProjectTab(
	projectId: string,
	storage: StorageLike | undefined = defaultStorage(),
): ProjectTabId {
	return readTabMap(storage)[projectId] ?? "board";
}

export function writeLastProjectTab(
	projectId: string,
	tab: ProjectTabId,
	storage: StorageLike | undefined = defaultStorage(),
): void {
	if (!storage || !projectId) return;
	try {
		const current = readTabMap(storage);
		if (current[projectId] === tab) return;
		storage.setItem(PROJECT_LAST_TAB_KEY, JSON.stringify({ ...current, [projectId]: tab }));
	} catch {
		// Ignore quota or privacy-mode storage errors.
	}
}

export function resolveProjectTab(tab: ProjectTabId, options: { canCrew: boolean }): ProjectTabId {
	if (!options.canCrew && (tab === "map" || tab === "studio" || tab === "crew")) {
		return "board";
	}
	return tab;
}

export function projectTabFromPathname(pathname: string): { projectId: string; tab: ProjectTabId } | null {
	const trimmed = pathname.replace(/\/+$/, "");
	const match = /^\/projects\/([^/]+)(?:\/(.+))?$/.exec(trimmed);
	if (!match) return null;
	const projectId = decodeURIComponent(match[1]!);
	const rest = match[2];
	if (!rest) return { projectId, tab: "board" };
	if (rest === "map") return { projectId, tab: "map" };
	if (rest === "studio") return { projectId, tab: "studio" };
	if (rest === "crew/manage") return { projectId, tab: "crew" };
	if (rest === "specs") return { projectId, tab: "specs" };
	if (rest === "settings") return { projectId, tab: "settings" };
	return null;
}
