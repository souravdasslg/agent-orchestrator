// @vitest-environment node
// Fork addition (Shell): unit tests for per-project last-tab persistence,
// pathname tab detection, and crew-availability fallback.

import { describe, expect, it } from "vitest";
import {
	PROJECT_LAST_TAB_KEY,
	projectTabFromPathname,
	readLastProjectTab,
	resolveProjectTab,
	writeLastProjectTab,
} from "./project-tab-prefs";

function createMemoryStorage() {
	const store = new Map<string, string>();
	return {
		store,
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => {
			store.set(key, value);
		},
	};
}

describe("project-tab-prefs", () => {
	it("defaults to board and remembers each project's last tab independently", () => {
		const storage = createMemoryStorage();
		expect(readLastProjectTab("ao-demo", storage)).toBe("board");

		writeLastProjectTab("ao-demo", "map", storage);
		writeLastProjectTab("docs-site", "settings", storage);
		expect(readLastProjectTab("ao-demo", storage)).toBe("map");
		expect(readLastProjectTab("docs-site", storage)).toBe("settings");
		expect(readLastProjectTab("mobile-app", storage)).toBe("board");
		expect(storage.store.has(PROJECT_LAST_TAB_KEY)).toBe(true);
	});

	it("ignores malformed or unknown stored tab values", () => {
		const storage = createMemoryStorage();
		storage.setItem(PROJECT_LAST_TAB_KEY, JSON.stringify({ "ao-demo": "unknown", "docs-site": "studio" }));
		expect(readLastProjectTab("ao-demo", storage)).toBe("board");
		expect(readLastProjectTab("docs-site", storage)).toBe("studio");

		storage.setItem(PROJECT_LAST_TAB_KEY, "not-json");
		expect(readLastProjectTab("docs-site", storage)).toBe("board");
	});

	it("detects project tab pathnames while ignoring session and crew room routes", () => {
		expect(projectTabFromPathname("/projects/ao-demo")).toEqual({ projectId: "ao-demo", tab: "board" });
		expect(projectTabFromPathname("/projects/ao-demo/")).toEqual({ projectId: "ao-demo", tab: "board" });
		expect(projectTabFromPathname("/projects/ao-demo/map")).toEqual({ projectId: "ao-demo", tab: "map" });
		expect(projectTabFromPathname("/projects/ao-demo/studio")).toEqual({ projectId: "ao-demo", tab: "studio" });
		expect(projectTabFromPathname("/projects/ao-demo/crew/manage")).toEqual({ projectId: "ao-demo", tab: "crew" });
		expect(projectTabFromPathname("/projects/ao-demo/settings")).toEqual({ projectId: "ao-demo", tab: "settings" });

		expect(projectTabFromPathname("/projects/ao-demo/crew")).toBeNull();
		expect(projectTabFromPathname("/projects/ao-demo/sessions/s1")).toBeNull();
		expect(projectTabFromPathname("/needs-you")).toBeNull();
	});

	it("falls back to board for crew-gated tabs when crew is unavailable", () => {
		expect(resolveProjectTab("map", { canCrew: false })).toBe("board");
		expect(resolveProjectTab("studio", { canCrew: false })).toBe("board");
		expect(resolveProjectTab("crew", { canCrew: false })).toBe("board");
		expect(resolveProjectTab("settings", { canCrew: false })).toBe("settings");
		expect(resolveProjectTab("studio", { canCrew: true })).toBe("studio");
	});
});
