// Fork addition (Map): shared Playwright setup serving compact fictional codemap JSON fixtures via page.route.
import type { Page } from "@playwright/test";
import { installFakeAgent } from "./fake-bridge";

export interface CodemapFixtureBundle {
	overview: Record<string, unknown>;
	packages: Record<string, unknown>;
	focus: Record<string, unknown>;
	data: Record<string, unknown>;
	search: { query: string; hits: Array<Record<string, unknown>> };
	trace: Record<string, unknown>;
	changes: Record<string, unknown>;
}

function buildFictionalFixtureBundle(projectId: string): CodemapFixtureBundle {
	const builtAt = new Date().toISOString();
	const layers = [
		{ id: "renderer", name: "Renderer", color: "#5cc8e8", order: 0 },
		{ id: "desktop", name: "Desktop", color: "#a993f5", order: 1 },
		{ id: "entry", name: "Entry points", color: "#62cf9c", order: 2 },
		{ id: "services", name: "Services", color: "#f08cb0", order: 3 },
		{ id: "storage", name: "Storage", color: "#8eabd2", order: 5 },
		{ id: "core", name: "Core", color: "#c9ced6", order: 6 },
	];
	const groups = [
		{ id: "web/views", label: "views", layer: "renderer", lines: 18400, files: 42, packages: 4, ruleGlob: "**/views/**", ruleOrigin: "default" },
		{ id: "desktop/bridge", label: "bridge", layer: "desktop", lines: 4200, files: 9, packages: 2, ruleGlob: "main/**", ruleOrigin: "default" },
		{ id: "internal/httpd", label: "httpd", layer: "entry", lines: 12600, files: 18, packages: 3, ruleGlob: "internal/httpd/**", ruleOrigin: "default" },
		{ id: "internal/service", label: "service", layer: "services", lines: 34200, files: 54, packages: 8, ruleGlob: "internal/service/**", ruleOrigin: "default" },
		{ id: "internal/storage", label: "storage", layer: "storage", lines: 16800, files: 22, packages: 3, ruleGlob: "internal/storage/**", ruleOrigin: "default" },
		{ id: "internal/domain", label: "domain", layer: "core", lines: 9100, files: 15, packages: 2, ruleGlob: "internal/domain/**", ruleOrigin: "default" },
	];
	const rollups = [
		{ scope: "group", fromId: "web/views", toId: "internal/httpd", kind: "http", count: 48, upward: false },
		{ scope: "group", fromId: "internal/httpd", toId: "internal/service", kind: "import", count: 14, upward: false },
		{ scope: "group", fromId: "internal/service", toId: "internal/storage", kind: "import", count: 11, upward: false },
		{ scope: "group", fromId: "internal/service", toId: "internal/domain", kind: "import", count: 19, upward: false },
		{ scope: "group", fromId: "internal/service", toId: "internal/httpd", kind: "import", count: 4, upward: true },
	];
	return {
		overview: {
			projectId,
			projectName: projectId,
			checkout: `/tmp/${projectId}`,
			branch: "main",
			commit: "a1b2c3d",
			status: "ready",
			builtAt,
			goPackages: 22,
			tsFiles: 51,
			goImports: 48,
			totalImports: 48,
			languageCounts: [
				{ language: "go", files: 109, packages: 22, imports: 48 },
				{ language: "typescript", files: 51, packages: 6, imports: 32 },
			],
			routesCount: 48,
			tablesCount: 6,
			groupedByFolder: false,
			layers,
			groups,
			rollups,
			layerRollups: [],
			outside: [
				{ id: "outside:sqlite", name: "SQLite", detail: "modernc.org/sqlite", fromGroups: ["internal/storage"] },
			],
			unreadFolders: [{ path: "scripts/release", language: "Shell", files: 3, lines: 110 }],
			rules: [],
		},
		packages: {
			groupId: "internal/service",
			layer: "services",
			ruleGlob: "internal/service/**",
			above: ["internal/httpd/handlers"],
			below: ["internal/domain", "internal/storage/sqlite"],
			upwardEvidence: [],
			packages: [
				{
					id: "pkg:internal/service/beacon",
					name: "beacon",
					pkg: "internal/service/beacon",
					lines: 6420,
					files: 6,
					fileList: [
						{ path: "internal/service/beacon/runner.go", name: "runner.go", lines: 410 },
						{ path: "internal/service/beacon/scheduler.go", name: "scheduler.go", lines: 280 },
					],
					imports: ["internal/domain", "internal/storage/sqlite"],
					importedBy: ["internal/httpd/handlers"],
					upward: [],
				},
			],
		},
		focus: {
			node: {
				id: "sym:internal/service/beacon:BeaconService.Run",
				kind: "symbol",
				name: "BeaconService.Run",
				path: "internal/service/beacon/runner.go",
				lineStart: 42,
				lineEnd: 98,
				precision: "resolved",
				source: "go",
				pkg: "internal/service/beacon",
				groupId: "internal/service",
				layer: "services",
				metaJson: JSON.stringify({ symbolKind: "method", signature: "func (s *BeaconService) Run(ctx context.Context) error" }),
			},
			lines: 56,
			callers: [
				{
					nodeId: "sym:internal/httpd/handlers:HandleRun",
					name: "HandleRun",
					path: "internal/httpd/handlers/beacon.go",
					line: 28,
					layer: "entry",
					groupId: "internal/httpd",
					pkg: "internal/httpd/handlers",
					kind: "call",
					precision: "resolved",
					evidence: [],
				},
			],
			calls: [
				{
					nodeId: "sym:internal/storage/sqlite:Store.SaveRun",
					name: "Store.SaveRun",
					path: "internal/storage/sqlite/beacon_store.go",
					line: 74,
					layer: "storage",
					groupId: "internal/storage",
					pkg: "internal/storage/sqlite",
					kind: "call",
					precision: "resolved",
					evidence: [],
				},
			],
			writes: [
				{
					id: "query:InsertBeaconRun",
					name: "InsertBeaconRun",
					verb: "INSERT",
					isWrite: true,
					table: "beacon_runs",
					filePath: "internal/storage/sqlite/queries/beacon.sql",
					line: 12,
					storeCaller: "Store.SaveRun",
					storeFile: "internal/storage/sqlite/beacon_store.go",
					storeLine: 74,
				},
			],
			reads: [],
			snippet: [
				{ line: 42, text: "func (s *BeaconService) Run(ctx context.Context) error {", highlight: true },
				{ line: 43, text: "\treturn s.store.SaveRun(ctx)" },
				{ line: 44, text: "}" },
			],
		},
		data: {
			tables: [
				{
					id: "table:beacon_runs",
					name: "beacon_runs",
					filePath: "internal/storage/sqlite/migrations/0001_beacon.sql",
					line: 1,
					columns: ["id", "status", "started_at", "finished_at"],
					addedColumns: 0,
					readCount: 2,
					writeCount: 1,
					queries: [
						{
							id: "query:InsertBeaconRun",
							name: "InsertBeaconRun",
							verb: "INSERT",
							isWrite: true,
							table: "beacon_runs",
							filePath: "internal/storage/sqlite/queries/beacon.sql",
							line: 12,
							storeCaller: "Store.SaveRun",
							storeFile: "internal/storage/sqlite/beacon_store.go",
							storeLine: 74,
						},
					],
					routes: ["POST /api/v1/beacons/run"],
				},
			],
		},
		search: {
			query: "BeaconService",
			hits: [
				{
					nodeId: "sym:internal/service/beacon:BeaconService.Run",
					kind: "symbol",
					name: "BeaconService.Run",
					path: "internal/service/beacon/runner.go",
					lineStart: 42,
					pkg: "internal/service/beacon",
					groupId: "internal/service",
					layer: "services",
					rank: -1.2,
				},
			],
		},
		trace: {
			name: "Run beacon",
			from: "sym:web/views/BeaconButton:onRun",
			to: "query:InsertBeaconRun",
			languages: ["TypeScript", "Go", "SQL"],
			fileCount: 6,
			copyText: "Trace: Run beacon",
			hops: [
				{ step: 1, nodeId: "n1", label: "BeaconButton.onRun", shortLabel: "Run button", lane: "renderer", edgeKind: "call", provenance: "call · tree-sitter", precision: "resolved", filePath: "web/views/BeaconButton.tsx", line: 18 },
				{ step: 2, nodeId: "n2", label: "bridge:beacon-token", shortLabel: "Bridge token", lane: "desktop", edgeKind: "ipc", provenance: "IPC · bridge", precision: "resolved", filePath: "desktop/bridge/beacon.ts", line: 9, side: true },
				{ step: 3, nodeId: "n3", label: "POST /api/v1/beacons/run", shortLabel: "POST /beacons/run", lane: "entry", edgeKind: "http", provenance: "route · chi", precision: "resolved", filePath: "internal/httpd/handlers/beacon.go", line: 28 },
				{ step: 4, nodeId: "n4", label: "BeaconService.Run", shortLabel: "BeaconService.Run", lane: "services", edgeKind: "call", provenance: "call · go/ast", precision: "resolved", filePath: "internal/service/beacon/runner.go", line: 42 },
				{ step: 5, nodeId: "n5", label: "Store.SaveRun", shortLabel: "Store.SaveRun", lane: "storage", edgeKind: "call", provenance: "call · go/ast", precision: "resolved", filePath: "internal/storage/sqlite/beacon_store.go", line: 74 },
				{ step: 6, nodeId: "n6", label: "INSERT beacon_runs", shortLabel: "INSERT beacon_runs", lane: "database", edgeKind: "write", provenance: "query · sqlc", precision: "resolved", filePath: "internal/storage/sqlite/queries/beacon.sql", line: 12 },
			],
		},
		changes: {
			branch: "feat/beacon-retry",
			base: "main",
			worktreeName: "beacon-retry",
			commitsAhead: 2,
			filesChanged: 2,
			totalAdded: 64,
			totalDeleted: 12,
			changedGroups: [
				{ groupId: "internal/service", layer: "services", files: 2, added: 64, deleted: 12, total: 76 },
			],
			changedPackages: ["internal/service/beacon"],
			blastRadiusGroups: ["internal/httpd"],
			blastRadiusPkgs: ["internal/httpd/handlers"],
			files: [
				{ path: "internal/service/beacon/runner.go", groupId: "internal/service", pkg: "internal/service/beacon", layer: "services", added: 52, deleted: 10 },
			],
			suggestedTests: ["go test ./internal/service/beacon/..."],
		},
	};
}

export function loadCodemapFixtures(projectId = "lantern-app"): CodemapFixtureBundle {
	return buildFictionalFixtureBundle(projectId);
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
			files: ["web/views/BeaconButton.tsx"],
			groups: ["web/views"],
		},
		{
			memberId: "reviewer",
			name: "Reviewer",
			role: "reviewer",
			status: "editing",
			files: ["internal/service/beacon/runner.go"],
			groups: ["internal/service"],
			activeFile: "internal/service/beacon/runner.go",
		},
	],
	timeline: [
		{ memberId: "builder", name: "Builder", role: "builder", startMin: 0, endMin: 8, files: 1, groups: ["web/views"] },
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
	const projectId = opts.projectId ?? "lantern-app";
	const bundle = loadCodemapFixtures(projectId);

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
