import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PlansFake } from "../../src/renderer/lib/plans/plans-fake";
import { loadCodemapFixtures } from "../support/codemap";
import { fakeCrew } from "../support/crew-studio";
import { installFakeAgent, installFakeBridge, type FakeWorker } from "../support/fake-bridge";
import { openInspector } from "../support/open-inspector";
import { sweepPageForBrandLeaks } from "./brand-sweep-helpers";

type ThemeMode = "dark" | "light";
type WindowMaterial = "solid" | "subtle" | "glass";
type FixtureProfile = "standard" | "empty" | "first-run" | "loading" | "error";

interface CaptureShot {
	name: string;
	board: string | null;
	route: string;
	theme: ThemeMode;
	material: WindowMaterial;
	profile: FixtureProfile;
	prepare?: (page: Page) => Promise<void>;
	cleanup?: (page: Page) => Promise<void>;
}

interface MeasuredBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface MeasuredStyles {
	color: string;
	backgroundColor: string;
	borderTopColor: string;
	borderRightColor: string;
	borderBottomColor: string;
	borderLeftColor: string;
	borderRadius: string;
	fontFamily: string;
	fontSize: string;
	fontWeight: string;
	lineHeight: string;
	opacity: string;
	boxShadow: string;
	backdropFilter: string;
	clipPath: string;
	animationName: string;
	transitionDuration: string;
}

interface MeasuredElement {
	key: string;
	selector: string;
	tag: string;
	role: string | null;
	slot: string | null;
	testId: string | null;
	aoTarget: string | null;
	box: MeasuredBox;
	styles: MeasuredStyles;
}

interface ShotCaptureRecord {
	shot: string;
	board: string | null;
	route: string;
	theme: ThemeMode;
	material: WindowMaterial;
	platform: "darwin";
	viewport: { width: number; height: number; deviceScaleFactor: number };
	document: {
		title: string;
		theme: string | null;
		styleTheme: string | null;
		aoPlatform: string | null;
		windowTranslucent: boolean;
		windowMaterial: string | null;
		bhq: boolean;
	};
	brandSweep: {
		checked: boolean;
		leaks: string[];
	};
	landmarks: Record<string, MeasuredElement>;
	elements: MeasuredElement[];
}

const VIEWPORT = { width: 1440, height: 900 } as const;
const DEVICE_SCALE_FACTOR = 2;
const MAC_USER_AGENT =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36";

const DEFAULT_CAPTURE_ROOT = "/Volumes/Felix/Work/ao-crew-wip-2026-12-08/builder-hq/capture";
const REPO_ROOT = path.resolve(__dirname, "../../..");

const WALLPAPER_GRADIENT = [
	"radial-gradient(1200px 700px at 18% 22%, #3a4f8f 0%, transparent 60%)",
	"radial-gradient(900px 600px at 82% 30%, #7a3f6e 0%, transparent 62%)",
	"radial-gradient(1000px 700px at 60% 95%, #1f6f6a 0%, transparent 60%)",
	"#141826",
].join(", ");

const PROJECT_ID = "ao-demo";
const CHAT_SESSION_ID = "ao-demo-1";
const TERMINAL_SESSION_ID = "ao-demo-4";
const FIXED_ISO = "2026-12-01T10:00:00.000Z";

const STANDARD_WORKERS: FakeWorker[] = [
	{
		id: CHAT_SESSION_ID,
		title: "Fix login redirect",
		mode: "chat",
		provider: "claude-code",
		branch: "fix/login-redirect",
		status: "working",
		activity: "active",
		createdAt: FIXED_ISO,
	},
	{
		id: "ao-demo-2",
		title: "Cache user avatars",
		mode: "chat",
		provider: "codex",
		branch: "feat/avatar-cache",
		status: "ci_failed",
		activity: "waiting_input",
		createdAt: FIXED_ISO,
	},
	{
		id: "ao-demo-3",
		title: "Tidy the settings page",
		mode: "chat",
		provider: "claude-code",
		branch: "chore/settings-ui",
		status: "review_pending",
		activity: "idle",
		createdAt: FIXED_ISO,
	},
	{
		id: TERMINAL_SESSION_ID,
		title: "Add CSV export",
		mode: "tui",
		provider: "codex",
		branch: "feat/csv-export",
		status: "working",
		activity: "active",
		createdAt: FIXED_ISO,
	},
	{
		id: "ao-demo-5",
		title: "Legacy banner cleanup",
		mode: "chat",
		provider: "claude-code",
		branch: "chore/legacy-cleanup",
		status: "terminated",
		activity: "exited",
		createdAt: FIXED_ISO,
	},
];

const LANDMARK_SELECTORS: ReadonlyArray<readonly [string, string]> = [
	["sidebar", '[data-shell-sidebar="true"], [data-slot="sidebar-container"], [role="complementary"]'],
	["brand", "[data-sidebar-brand], [data-brand-label]"],
	["sidebarFooter", '[data-slot="sidebar-footer"]'],
	["topbar", '[data-shell-strip], [data-testid="page-topbar"], [data-testid="session-topbar-host"], header'],
	["main", 'main, .center-panel-surface, [data-testid="shell-home"]'],
	["heading", 'main h1, [role="dialog"] h1, [role="dialog"] h2, h1'],
	["board", '[data-testid="board"]'],
	["inspector", '#inspector, [data-slot="inspector-container"]'],
	["composer", '[data-chat-composer-box], [data-testid="chat-composer"]'],
	["dialog", '[data-slot="command-dialog-content"], [data-slot="dialog-content"], [role="dialog"]'],
	["sessionBody", '[data-testid="crew-room"], [data-session-view], [role="log"]'],
	["studioStage", '[data-testid="studio-floor-stage"]'],
	["mapCanvas", '[data-testid="map-overview-canvas"], [data-testid="map-screen"]'],
	["plansPage", '[data-testid="plans-page"]'],
];

function isInsideDir(parentDir: string, candidatePath: string): boolean {
	const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveCaptureRunDir(): { runName: string; runDir: string } {
	const rootDir = path.resolve(process.env.BHQ_CAPTURE_DIR?.trim() || DEFAULT_CAPTURE_ROOT);
	const rawRun = process.env.BHQ_CAPTURE_RUN?.trim();
	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
	const runName = rawRun && rawRun !== "auto" ? rawRun : `run-${stamp}`;
	const runDir = path.resolve(rootDir, runName);
	if (isInsideDir(REPO_ROOT, runDir)) {
		throw new Error(`Capture output path must stay outside the git repository: ${runDir}`);
	}
	mkdirSync(runDir, { recursive: true });
	return { runName, runDir };
}

function buildSampleConversation() {
	return {
		conversationId: "conv-ao-demo-1",
		sessionId: CHAT_SESSION_ID,
		harness: "claude-code",
		mode: "chat",
		controller: "ready",
		settings: {},
		oldestSequence: 1,
		latestSequence: 6,
		hasMoreBefore: false,
		turns: [
			{
				id: "turn-1",
				state: "completed",
				providerTurnId: "provider-turn-1",
				requestedAt: FIXED_ISO,
				startedAt: FIXED_ISO,
				completedAt: "2026-12-01T10:00:42.000Z",
			},
		],
		messages: [
			{
				kind: "message",
				id: "msg-user-1",
				turnId: "turn-1",
				sequence: 1,
				revision: 0,
				role: "user",
				origin: "human",
				text: "Fix the post-login redirect so returning users land on their previous route.",
				streaming: false,
				createdAt: FIXED_ISO,
			},
			{
				kind: "message",
				id: "msg-assistant-1",
				turnId: "turn-1",
				sequence: 6,
				revision: 0,
				role: "assistant",
				origin: "provider",
				text: "Updated `src/auth/redirect.ts` to validate same-origin return paths and added a regression test covering nested routes.",
				streaming: false,
				createdAt: "2026-12-01T10:00:42.000Z",
			},
		],
		activities: [
			{
				kind: "activity",
				id: "act-1",
				turnId: "turn-1",
				sequence: 2,
				revision: 1,
				activityKind: "file_change",
				status: "completed",
				summary: "Edited src/auth/redirect.ts",
				detail: {},
				createdAt: FIXED_ISO,
			},
			{
				kind: "activity",
				id: "act-2",
				turnId: "turn-1",
				sequence: 4,
				revision: 1,
				activityKind: "command",
				status: "completed",
				summary: "npm test -- redirect",
				detail: { command: "npm test -- redirect", exitCode: 0 },
				createdAt: FIXED_ISO,
			},
		],
	};
}

async function installCaptureEnvironment(
	page: Page,
	opts: { theme: ThemeMode; material: WindowMaterial; profile: FixtureProfile },
): Promise<void> {
	const { theme, material, profile } = opts;

	await page.addInitScript(
		({ themeMode, windowMaterial, wallpaper }) => {
			const setDarwinPlatform = () => {
				if (document.documentElement) {
					document.documentElement.dataset.aoPlatform = "darwin";
					document.documentElement.dataset.windowMaterial = windowMaterial;
				}
			};
			setDarwinPlatform();
			document.addEventListener("DOMContentLoaded", setDarwinPlatform, { once: true });

			try {
				localStorage.setItem("ao.shell", "1");
				localStorage.setItem("ao.crew", "1");
				localStorage.setItem("ao.crew.autoplay", "0");
				localStorage.setItem("ao.crew.engine", "sample");
				localStorage.setItem("ao.plans", "1");
				localStorage.setItem("ao.theme", themeMode);
				localStorage.setItem("ao.windowMaterial", windowMaterial);
				localStorage.setItem("ao.windowTranslucency", windowMaterial === "solid" ? "false" : "true");
			} catch {
				/* ignore storage errors */
			}

			if (windowMaterial !== "solid") {
				const injectBackdrop = () => {
					if (!document.head || document.getElementById("bhq-capture-wallpaper")) return;
					const style = document.createElement("style");
					style.id = "bhq-capture-wallpaper";
					style.textContent = `html:root[data-window-translucent="true"] { background: ${wallpaper}; }`;
					document.head.appendChild(style);
				};
				if (document.head) injectBackdrop();
				else document.addEventListener("DOMContentLoaded", injectBackdrop, { once: true });
			}
		},
		{ themeMode: theme, windowMaterial: material, wallpaper: WALLPAPER_GRADIENT },
	);

	if (profile === "error") {
		await installFakeBridge(page, {
			daemonState: "error",
			version: "0.15.3",
		});
		await page.addInitScript(() => {
			const ao = (window as unknown as {
				ao?: {
					daemon: {
						getStatus: () => Promise<unknown>;
						onStatus: (cb: (status: unknown) => void) => () => void;
					};
				};
			}).ao;
			if (!ao) return;
			const errStatus = {
				state: "error",
				code: "daemon_unreachable",
				message: "The background service did not respond on 127.0.0.1:8080.",
				details: "connect ECONNREFUSED 127.0.0.1:8080",
			};
			ao.daemon.getStatus = async () => errStatus;
			ao.daemon.onStatus = (cb) => {
				cb(errStatus);
				return () => undefined;
			};
		});
		return;
	}

	const workers = profile === "standard" ? STANDARD_WORKERS : [];
	await installFakeAgent(page, {
		projectId: PROJECT_ID,
		projectName: PROJECT_ID,
		expandProject: profile === "standard",
		workers,
		platform: "MacIntel",
		version: "0.15.3",
	});

	if (profile === "loading") {
		await page.addInitScript(() => {
			window.__aoFakeAgent?.setSnapshotFailures(10);
		});
		return;
	}

	if (profile === "first-run") {
		await page.addInitScript(() => {
			if (window.__aoFakeAgent) {
				window.__aoFakeAgent.snapshot = () => [];
			}
		});
	}

	const codemapBundle = loadCodemapFixtures(PROJECT_ID);
	const plansFake = new PlansFake();
	const sampleConversation = buildSampleConversation();

	await page.route(`**/api/v1/projects/${PROJECT_ID}`, (route) =>
		route.fulfill({
			json: {
				project: {
					id: PROJECT_ID,
					name: PROJECT_ID,
					path: `/Users/demo/code/${PROJECT_ID}`,
					kind: "single_repo",
					folderMissing: false,
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);

	await page.route(`**/api/v1/projects/${PROJECT_ID}/codemap**`, (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/codemap/events")) {
			return route.fulfill({
				status: 200,
				headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
				body: "",
			});
		}
		if (pathname.includes("/codemap/groups/")) return route.fulfill({ json: codemapBundle.packages });
		if (pathname.includes("/codemap/nodes/")) return route.fulfill({ json: codemapBundle.focus });
		if (pathname.endsWith("/codemap/data")) return route.fulfill({ json: codemapBundle.data });
		if (pathname.endsWith("/codemap/search")) return route.fulfill({ json: codemapBundle.search });
		if (pathname.endsWith("/codemap/trace")) return route.fulfill({ json: codemapBundle.trace });
		if (pathname.endsWith("/codemap/changes")) return route.fulfill({ json: codemapBundle.changes });
		return route.fulfill({ json: codemapBundle.overview });
	});

	await page.route("**/api/v1/plans**", async (route) => {
		const url = new URL(route.request().url());
		if (url.pathname === "/api/v1/plans") {
			const project = url.searchParams.get("project") ?? undefined;
			const older = url.searchParams.get("older") === "1";
			const source = url.searchParams.get("source") === "ao" ? "ao" : "all";
			const plans = await plansFake.list({ projectId: project, older, source });
			await route.fulfill({ json: { plans } });
			return;
		}
		if (url.pathname.endsWith("/events")) {
			await route.abort();
			return;
		}
		const planId = decodeURIComponent(url.pathname.split("/api/v1/plans/")[1] ?? "");
		try {
			const detail = await plansFake.get(planId);
			await route.fulfill({ json: detail });
		} catch {
			await route.fulfill({ status: 404, json: { error: { code: "PLAN_NOT_FOUND", message: "Not found" } } });
		}
	});

	await page.route(`**/api/v1/sessions/${CHAT_SESSION_ID}/**`, (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
			return route.fulfill({ json: sampleConversation });
		}
		if (pathname.endsWith("/conversation/models")) return route.fulfill({ json: { models: [], selected: {} } });
		if (pathname.endsWith("/conversation/skills")) return route.fulfill({ json: { skills: [] } });
		if (pathname.endsWith("/workspace/files")) {
			return route.fulfill({
				json: {
					files: [{ path: "src/auth/redirect.ts", status: "modified", additions: 14, deletions: 3 }],
					truncated: false,
				},
			});
		}
		if (pathname.endsWith("/interface-transition")) {
			return route.fulfill({ json: { supported: true, targetMode: "tui" } });
		}
		return route.fulfill({ json: {} });
	});

	await page.route("**/api/v1/usage/sessions**", (route) =>
		route.fulfill({
			json: {
				sessions: [
					{ sessionId: CHAT_SESSION_ID, totalTokens: 42_500, incomplete: false },
					{ sessionId: "ao-demo-2", totalTokens: 18_200, incomplete: false },
				],
			},
		}),
	);

	await page.route("**/api/v1/automations**", (route) =>
		route.fulfill({ json: { automations: [] } }),
	);

	await page.route("**/api/v1/conversations/search**", (route) =>
		route.fulfill({ json: { results: [] } }),
	);

	await page.route("**/api/v1/search/sessions**", (route) =>
		route.fulfill({ json: { results: [] } }),
	);

	await page.route("**/api/v1/search/index-status**", (route) =>
		route.fulfill({ json: { indexed: true, catchingUp: false } }),
	);
}

async function waitForSettledPaint(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
		);
	});
	await page.waitForTimeout(150);
}

async function waitForHome(page: Page): Promise<void> {
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });
}

async function waitForConversation(page: Page): Promise<void> {
	await expect(page.getByRole("log", { name: "Conversation" })).toBeVisible({ timeout: 15_000 });
}

async function waitForMain(page: Page): Promise<void> {
	await expect(page.locator("main").first()).toBeVisible({ timeout: 15_000 });
}

async function openCommandPaletteWithQuery(page: Page, query: string): Promise<void> {
	await waitForHome(page);
	await page.keyboard.press("Meta+k");
	const input = page.locator('[cmdk-input], input[placeholder*="Search"]').first();
	await expect(input).toBeVisible({ timeout: 10_000 });
	await input.fill(query);
}

async function openSettingsSection(page: Page, sectionLabel: string): Promise<void> {
	const settingsSidebar = page.locator('[data-slot="sidebar-container"]');
	await expect(settingsSidebar.getByRole("button", { name: "Appearance", exact: true })).toBeVisible({ timeout: 15_000 });
	if (sectionLabel !== "Appearance") {
		const btn = settingsSidebar.getByRole("button", { name: sectionLabel, exact: true }).first();
		await expect(btn).toBeVisible({ timeout: 10_000 });
		await btn.click();
	}
	await waitForSettledPaint(page);
}

async function closeOverlay(page: Page): Promise<void> {
	await page.keyboard.press("Escape");
	await page.waitForTimeout(100);
}

const SHOTS: readonly CaptureShot[] = [
	// Core / Home across dark, light, subtle, glass
	{
		name: "app-core-home-dark",
		board: "app-core-home-dark",
		route: "/#/",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: waitForHome,
	},
	{
		name: "app-core-home-light",
		board: "app-core-home-light",
		route: "/#/",
		theme: "light",
		material: "solid",
		profile: "standard",
		prepare: waitForHome,
	},
	{
		name: "app-core-home-subtle",
		board: null,
		route: "/#/",
		theme: "dark",
		material: "subtle",
		profile: "standard",
		prepare: waitForHome,
	},
	{
		name: "app-core-home-glass",
		board: "app-core-home-glass",
		route: "/#/",
		theme: "dark",
		material: "glass",
		profile: "standard",
		prepare: waitForHome,
	},

	// Session surfaces across themes and materials
	{
		name: "app-session-chat-dark",
		board: "app-session-chat-dark",
		route: `/#/projects/${PROJECT_ID}/sessions/${CHAT_SESSION_ID}`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: waitForConversation,
	},
	{
		name: "app-session-chat-light",
		board: "app-session-chat-light",
		route: `/#/projects/${PROJECT_ID}/sessions/${CHAT_SESSION_ID}`,
		theme: "light",
		material: "solid",
		profile: "standard",
		prepare: waitForConversation,
	},
	{
		name: "app-session-chat-subtle",
		board: null,
		route: `/#/projects/${PROJECT_ID}/sessions/${CHAT_SESSION_ID}`,
		theme: "dark",
		material: "subtle",
		profile: "standard",
		prepare: waitForConversation,
	},
	{
		name: "app-session-chat-glass",
		board: "app-session-chat-glass",
		route: `/#/projects/${PROJECT_ID}/sessions/${CHAT_SESSION_ID}`,
		theme: "dark",
		material: "glass",
		profile: "standard",
		prepare: waitForConversation,
	},
	{
		name: "app-session-files-dark",
		board: "app-session-files-dark",
		route: `/#/projects/${PROJECT_ID}/sessions/${CHAT_SESSION_ID}`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await waitForConversation(page);
			const openBtn = page.getByRole("button", { name: "Open inspector panel" });
			if (await openBtn.isVisible().catch(() => false)) {
				await openInspector(page);
			}
			const filesTab = page.locator("#inspector").getByRole("tab", { name: /Files/i }).first();
			if (await filesTab.isVisible().catch(() => false)) {
				await filesTab.click();
			}
		},
	},
	{
		name: "app-session-terminal-dark",
		board: "app-session-terminal-dark",
		route: `/#/projects/${PROJECT_ID}/sessions/${TERMINAL_SESSION_ID}`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.locator("[data-session-view], main").first()).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-session-new-task-dark",
		board: "app-session-new-task-dark",
		route: `/#/new?project=${PROJECT_ID}`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.locator('[aria-label="Message the agent"]')).toBeVisible({ timeout: 15_000 });
		},
	},

	// Board & list views
	{
		name: "app-lists-board-dark",
		board: "app-lists-board-dark",
		route: `/#/projects/${PROJECT_ID}`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("board")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-lists-prs-dark",
		board: "app-lists-prs-dark",
		route: "/#/pull-requests",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("pull-requests-view")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-lists-automations-dark",
		board: "app-lists-automations-dark",
		route: "/#/automations",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: waitForMain,
	},
	{
		name: "app-lists-artifacts-dark",
		board: "app-lists-artifacts-dark",
		route: "/#/artifacts",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: waitForMain,
	},
	{
		name: "app-lists-usage-dark",
		board: "app-lists-usage-dark",
		route: "/#/usage",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: waitForMain,
	},
	{
		name: "app-lists-archive-dark",
		board: "app-lists-archive-dark",
		route: `/#/archive?project=${PROJECT_ID}`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("shell-archive")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-lists-search-dark",
		board: "app-lists-search-dark",
		route: "/#/search?q=csv%20export",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("shell-search")).toBeVisible({ timeout: 15_000 });
		},
	},

	// Crew, Plans, Map, Studio
	{
		name: "app-crew-plans-dark",
		board: "app-crew-plans-dark",
		route: "/#/plans",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("plans-page")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-crew-crew-room-waiting-dark",
		board: "app-crew-crew-room-waiting-dark",
		route: `/#/projects/${PROJECT_ID}/crew`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("crew-room")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-crew-crew-room-running-dark",
		board: "app-crew-crew-room-running-dark",
		route: `/#/projects/${PROJECT_ID}/crew`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("crew-room")).toBeVisible({ timeout: 15_000 });
			await fakeCrew(page, (engine) => engine.setScenario("running"));
		},
	},
	{
		name: "app-crew-crew-page-members-dark",
		board: "app-crew-crew-page-members-dark",
		route: `/#/projects/${PROJECT_ID}/crew/manage`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.locator("[data-crew-member]").first()).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-crew-map-dark",
		board: "app-crew-map-dark",
		route: `/#/projects/${PROJECT_ID}/map`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("map-overview-canvas")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-crew-studio-chrome-dark",
		board: "app-crew-studio-chrome-dark",
		route: `/#/projects/${PROJECT_ID}/studio`,
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await expect(page.getByTestId("studio-floor-stage").locator("canvas")).toHaveCount(1, { timeout: 15_000 });
		},
	},

	// Settings sections
	{
		name: "app-core-look-dark",
		board: "app-core-look-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Appearance"),
		cleanup: closeOverlay,
	},
	{
		name: "app-core-look-light",
		board: "app-core-look-light",
		route: "/#/settings",
		theme: "light",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Appearance"),
		cleanup: closeOverlay,
	},
	{
		name: "app-core-agents-dark",
		board: "app-core-agents-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Agents"),
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-sessions-dark",
		board: "app-settings-sessions-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Sessions and chat"),
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-find-dark",
		board: "app-settings-find-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await openSettingsSection(page, "Sessions and chat");
			await page.getByTestId("fork-settings-search").fill("term");
			await waitForSettledPaint(page);
		},
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-browser-dark",
		board: "app-settings-browser-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Browser and computer use"),
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-shortcuts-dark",
		board: "app-settings-shortcuts-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Shortcuts"),
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-mac-dark",
		board: "app-settings-mac-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "This Mac"),
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-labs-dark",
		board: "app-settings-labs-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: async (page) => {
			await openSettingsSection(page, "Labs");
			const master = page.getByRole("switch", { name: "Show experiments" });
			if ((await master.getAttribute("aria-checked")) !== "true") {
				await master.click();
			}
			await waitForSettledPaint(page);
		},
		cleanup: closeOverlay,
	},
	{
		name: "app-settings-about-dark",
		board: "app-settings-about-dark",
		route: "/#/settings",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openSettingsSection(page, "Updates and about"),
		cleanup: closeOverlay,
	},

	// Command palette & states
	{
		name: "app-states-palette-dark",
		board: "app-states-palette-dark",
		route: "/#/",
		theme: "dark",
		material: "solid",
		profile: "standard",
		prepare: (page) => openCommandPaletteWithQuery(page, PROJECT_ID),
		cleanup: closeOverlay,
	},
	{
		name: "app-states-palette-light",
		board: "app-states-palette-light",
		route: "/#/",
		theme: "light",
		material: "solid",
		profile: "standard",
		prepare: (page) => openCommandPaletteWithQuery(page, PROJECT_ID),
		cleanup: closeOverlay,
	},
	{
		name: "app-states-empty-dark",
		board: "app-states-empty-dark",
		route: `/#/projects/${PROJECT_ID}`,
		theme: "dark",
		material: "solid",
		profile: "empty",
		prepare: async (page) => {
			await expect(page.getByTestId("board")).toBeVisible({ timeout: 15_000 });
			await fakeCrew(page, (engine) => engine.setScenario("empty"));
			await expect(page.getByTestId("shell-board-empty")).toBeVisible({ timeout: 10_000 });
		},
	},
	{
		name: "app-states-first-run-dark",
		board: "app-states-first-run-dark",
		route: "/#/",
		theme: "dark",
		material: "solid",
		profile: "first-run",
		prepare: waitForHome,
	},
	{
		name: "app-states-loading-dark",
		board: "app-states-loading-dark",
		route: "/#/",
		theme: "dark",
		material: "solid",
		profile: "loading",
		prepare: async (page) => {
			await expect(page.getByTestId("daemon-startup-loader")).toBeVisible({ timeout: 15_000 });
		},
	},
	{
		name: "app-states-error-dark",
		board: "app-states-error-dark",
		route: "/#/",
		theme: "dark",
		material: "solid",
		profile: "error",
		prepare: async (page) => {
			await expect(page.locator("section[aria-live]").first()).toBeVisible({ timeout: 15_000 });
		},
	},
];

function selectShots(): CaptureShot[] {
	const raw = process.env.BHQ_CAPTURE_SHOTS?.trim();
	if (!raw) return [...SHOTS];
	const filters = raw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	return SHOTS.filter((shot) =>
		filters.some((f) => shot.name === f || shot.name.startsWith(f) || shot.board === f),
	);
}

async function measureShotDom(page: Page): Promise<{
	documentInfo: ShotCaptureRecord["document"];
	landmarks: Record<string, MeasuredElement>;
	elements: MeasuredElement[];
}> {
	return page.evaluate((landmarkPairs) => {
		const round = (n: number) => Math.round(n * 100) / 100;
		const readStyles = (el: Element): MeasuredStyles => {
			const cs = getComputedStyle(el);
			return {
				color: cs.color,
				backgroundColor: cs.backgroundColor,
				borderTopColor: cs.borderTopColor,
				borderRightColor: cs.borderRightColor,
				borderBottomColor: cs.borderBottomColor,
				borderLeftColor: cs.borderLeftColor,
				borderRadius: cs.borderRadius,
				fontFamily: cs.fontFamily,
				fontSize: cs.fontSize,
				fontWeight: cs.fontWeight,
				lineHeight: cs.lineHeight,
				opacity: cs.opacity,
				boxShadow: cs.boxShadow,
				backdropFilter: cs.backdropFilter,
				clipPath: cs.clipPath,
				animationName: cs.animationName,
				transitionDuration: cs.transitionDuration,
			};
		};
		const toMeasured = (el: Element, key: string, selector: string): MeasuredElement | null => {
			const rect = el.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) return null;
			if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
				return null;
			}
			const cs = getComputedStyle(el);
			if (cs.visibility === "hidden" || cs.display === "none") return null;
			return {
				key,
				selector,
				tag: el.tagName.toLowerCase(),
				role: el.getAttribute("role"),
				slot: el.getAttribute("data-slot"),
				testId: el.getAttribute("data-testid"),
				aoTarget: el.getAttribute("data-ao-target"),
				box: {
					x: round(rect.left),
					y: round(rect.top),
					width: round(rect.width),
					height: round(rect.height),
				},
				styles: readStyles(el),
			};
		};

		const root = document.documentElement;
		const documentInfo = {
			title: document.title,
			theme: root.dataset.theme ?? null,
			styleTheme: root.dataset.styleTheme ?? null,
			aoPlatform: root.dataset.aoPlatform ?? null,
			windowTranslucent: root.dataset.windowTranslucent === "true",
			windowMaterial: root.dataset.windowMaterial ?? null,
			bhq: "bhq" in root.dataset,
		};

		const landmarks: Record<string, MeasuredElement> = {};
		for (const [key, selector] of landmarkPairs) {
			const matches = document.querySelectorAll(selector);
			for (const candidate of matches) {
				const measured = toMeasured(candidate, key, selector);
				if (measured) {
					landmarks[key] = measured;
					break;
				}
			}
		}

		const elements: MeasuredElement[] = [];
		const seen = new Set<Element>();
		const markedNodes = document.querySelectorAll(
			"[data-bhq-capture], [data-slot], [data-ao-target], [data-testid]",
		);
		let idx = 0;
		for (const node of markedNodes) {
			if (seen.has(node)) continue;
			seen.add(node);
			const captureKey =
				node.getAttribute("data-bhq-capture") ??
				node.getAttribute("data-ao-target") ??
				node.getAttribute("data-testid") ??
				node.getAttribute("data-slot") ??
				`el-${idx}`;
			const selector = node.getAttribute("data-bhq-capture")
				? `[data-bhq-capture="${node.getAttribute("data-bhq-capture")}"]`
				: node.getAttribute("data-testid")
					? `[data-testid="${node.getAttribute("data-testid")}"]`
					: node.getAttribute("data-ao-target")
						? `[data-ao-target="${node.getAttribute("data-ao-target")}"]`
						: `[data-slot="${node.getAttribute("data-slot")}"]`;
			const measured = toMeasured(node, captureKey, selector);
			if (measured) {
				elements.push(measured);
				idx += 1;
			}
		}

		return { documentInfo, landmarks, elements };
	}, LANDMARK_SELECTORS);
}

test("captures app surfaces across themes and materials with measured layout and brand sweep", async ({ browser }) => {
	test.setTimeout(300_000);
	const shots = selectShots();
	expect(shots.length, "At least one capture shot must match BHQ_CAPTURE_SHOTS").toBeGreaterThan(0);

	const { runName, runDir } = resolveCaptureRunDir();
	const groups = new Map<string, CaptureShot[]>();
	for (const shot of shots) {
		const groupKey = `${shot.theme}:${shot.material}:${shot.profile}`;
		const list = groups.get(groupKey) ?? [];
		list.push(shot);
		groups.set(groupKey, list);
	}

	const manifestShots: Array<{
		shot: string;
		board: string | null;
		route: string;
		theme: ThemeMode;
		material: WindowMaterial;
		profile: FixtureProfile;
		png: string;
		json: string;
		landmarkCount: number;
		elementCount: number;
		brandLeaks: string[];
	}> = [];
	const brandFailures: string[] = [];

	for (const groupShots of groups.values()) {
		const first = groupShots[0]!;
		const context = await browser.newContext({
			viewport: VIEWPORT,
			deviceScaleFactor: DEVICE_SCALE_FACTOR,
			userAgent: MAC_USER_AGENT,
			reducedMotion: "reduce",
		});
		const page = await context.newPage();
		try {
			await installCaptureEnvironment(page, {
				theme: first.theme,
				material: first.material,
				profile: first.profile,
			});

			for (const shot of groupShots) {
				await page.goto(shot.route);
				if (shot.prepare) {
					await shot.prepare(page);
				}
				await waitForSettledPaint(page);

				const leaks = await sweepPageForBrandLeaks(page);
				if (leaks.length > 0) {
					brandFailures.push(`${shot.name}: ${leaks.join(" | ")}`);
				}

				const { documentInfo, landmarks, elements } = await measureShotDom(page);
				expect(documentInfo.aoPlatform, `${shot.name}: data-ao-platform must be darwin`).toBe("darwin");
				expect(documentInfo.theme, `${shot.name}: data-theme mismatch`).toBe(shot.theme);
				expect(
					documentInfo.windowTranslucent,
					`${shot.name}: data-window-translucent mismatch`,
				).toBe(shot.material !== "solid");

				const pngFile = `${shot.name}.png`;
				const jsonFile = `${shot.name}.json`;
				const pngPath = path.join(runDir, pngFile);
				const jsonPath = path.join(runDir, jsonFile);

				await page.screenshot({ path: pngPath, animations: "disabled" });
				expect(statSync(pngPath).size, `${shot.name}: screenshot must be non-empty`).toBeGreaterThan(0);

				const record: ShotCaptureRecord = {
					shot: shot.name,
					board: shot.board,
					route: shot.route,
					theme: shot.theme,
					material: shot.material,
					platform: "darwin",
					viewport: {
						width: VIEWPORT.width,
						height: VIEWPORT.height,
						deviceScaleFactor: DEVICE_SCALE_FACTOR,
					},
					document: documentInfo,
					brandSweep: { checked: true, leaks },
					landmarks,
					elements,
				};
				writeFileSync(jsonPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");

				manifestShots.push({
					shot: shot.name,
					board: shot.board,
					route: shot.route,
					theme: shot.theme,
					material: shot.material,
					profile: shot.profile,
					png: pngFile,
					json: jsonFile,
					landmarkCount: Object.keys(landmarks).length,
					elementCount: elements.length,
					brandLeaks: leaks,
				});

				if (shot.cleanup) {
					await shot.cleanup(page);
				}
			}
		} finally {
			await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
			await context.close();
		}
	}

	const manifestPath = path.join(runDir, "manifest.json");
	writeFileSync(
		manifestPath,
		`${JSON.stringify(
			{
				run: runName,
				capturedAt: new Date().toISOString(),
				viewport: {
					width: VIEWPORT.width,
					height: VIEWPORT.height,
					deviceScaleFactor: DEVICE_SCALE_FACTOR,
				},
				platform: "darwin",
				shotCount: manifestShots.length,
				brandLeakCount: brandFailures.length,
				shots: manifestShots,
			},
			null,
			2,
		)}\n`,
		"utf8",
	);

	expect(brandFailures, `Brand leaks detected during capture:\n${brandFailures.join("\n")}`).toEqual([]);
});
