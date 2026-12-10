// Fork addition (Map): shared Playwright setup serving real-repo codemap JSON fixtures via page.route.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { installFakeAgent } from "./fake-bridge";

const FIXTURES_PATH = resolve(process.cwd(), "e2e/support/codemap-fixtures.json");

export interface CodemapFixtureBundle {
	overview: Record<string, unknown>;
	packages: Record<string, unknown>;
	focus: Record<string, unknown>;
	data: Record<string, unknown>;
	search: { query: string; hits: Array<Record<string, unknown>> };
	trace: Record<string, unknown>;
	changes: Record<string, unknown>;
}

let cachedBundle: CodemapFixtureBundle | null = null;
export function loadCodemapFixtures(): CodemapFixtureBundle {
	if (!cachedBundle) {
		cachedBundle = JSON.parse(readFileSync(FIXTURES_PATH, "utf8")) as CodemapFixtureBundle;
	}
	return cachedBundle;
}

const CREW_OVERLAY_FIXTURE = {
	jobId: "job-dark-mode",
	jobTitle: "Dark mode for the editor",
	attributed: true,
	penMemberId: "reviewer",
	durationMinutes: 16,
	members: [
		{
			memberId: "builder",
			name: "Builder",
			role: "builder",
			status: "done",
			files: ["frontend/src/renderer/components/map/MapShell.tsx"],
			groups: ["renderer/components"],
		},
		{
			memberId: "reviewer",
			name: "Reviewer",
			role: "reviewer",
			status: "editing",
			files: ["backend/internal/service/crew/jobs.go"],
			groups: ["internal/service"],
			activeFile: "backend/internal/service/crew/jobs.go",
		},
	],
	timeline: [
		{ memberId: "builder", name: "Builder", role: "builder", startMin: 0, endMin: 8, files: 1, groups: ["renderer/components"] },
		{ memberId: "reviewer", name: "Reviewer", role: "reviewer", startMin: 8, endMin: 16, files: 1, groups: ["internal/service"] },
	],
	unattributedFiles: [],
};

export interface SetupCodemapOptions {
	projectId?: string;
	overviewOverride?: Record<string, unknown>;
	withPopOutBridge?: boolean;
}

export async function setupCodemap(page: Page, opts: SetupCodemapOptions = {}) {
	const projectId = opts.projectId ?? "agent-orchestrator";
	const bundle = loadCodemapFixtures();

	if (opts.withPopOutBridge) {
		await page.addInitScript(() => {
			const calls: string[] = [];
			(window as unknown as Record<string, unknown>).__aoMapCalls = calls;
			(window as unknown as Record<string, unknown>).aoMap = {
				popOut: async (id: string) => {
					calls.push(`popOut:${id}`);
				},
				dockBack: async () => {
					calls.push("dockBack");
				},
				focus: async () => {
					calls.push("focus");
				},
				setKeepOnTop: async (on: boolean) => {
					calls.push(`keepOnTop:${on}`);
				},
				state: async () => ({ projectId: null, keepOnTop: false }),
				onChange: () => () => {},
				onDockedBack: () => () => {},
				openFile: async (req: { filePath: string; line?: number }) => {
					calls.push(`openFile:${req.filePath}:${req.line ?? 0}`);
				},
				openRoom: async (req: { projectId: string; jobId?: string }) => {
					calls.push(`openRoom:${req.projectId}:${req.jobId ?? ""}`);
				},
				onShowRoom: () => () => {},
			};
		});
	}

	await installFakeAgent(page, {
		projectId,
		projectName: projectId,
		expandProject: true,
		workers: [],
	});

	await page.route(`**/api/v1/projects/${projectId}`, (route) =>
		route.fulfill({
			json: {
				project: {
					id: projectId,
					name: projectId,
					path: `/tmp/${projectId}`,
					kind: "single_repo",
					folderMissing: false,
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);

	await page.route(`**/api/v1/projects/${projectId}/codemap**`, (route) => {
		const url = new URL(route.request().url());
		const p = url.pathname;
		if (p.endsWith("/codemap/events")) {
			return route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
				body: "",
			});
		}
		if (p.includes("/codemap/groups/")) return route.fulfill({ json: bundle.packages });
		if (p.includes("/codemap/nodes/")) return route.fulfill({ json: bundle.focus });
		if (p.endsWith("/codemap/data")) return route.fulfill({ json: bundle.data });
		if (p.endsWith("/codemap/search")) return route.fulfill({ json: bundle.search });
		if (p.endsWith("/codemap/trace")) return route.fulfill({ json: bundle.trace });
		if (p.endsWith("/codemap/changes")) return route.fulfill({ json: bundle.changes });
		if (p.includes("/codemap/crew/")) return route.fulfill({ json: CREW_OVERLAY_FIXTURE });
		return route.fulfill({ json: { ...bundle.overview, ...(opts.overviewOverride ?? {}) } });
	});
}
