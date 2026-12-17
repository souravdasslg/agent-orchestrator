import { expect, test, type Page, type Route } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

async function openDetails(page: Page) {
	const toggle = page.getByTestId("session-header-details-toggle");
	await expect(toggle).toBeVisible({ timeout: 15_000 });
	if ((await toggle.getAttribute("aria-pressed")) !== "true") {
		await toggle.click();
	}
	const inspector = page.locator("#inspector");
	await expect(inspector).toBeVisible({ timeout: 15_000 });
	return inspector;
}

const PROJECT_ID = "ao-demo";
const SESSION_ID = "ao-demo-work";
const TERMINAL_ID = "ao-demo-term";
const PR_URL = "https://github.com/org/ao-demo/pull/142";
const NOW = "2026-12-17T10:00:00.000Z";
const FILE_PATH = "src/auth/redirect.ts";

const FILE_BEFORE = [
	'import { session } from "./session";',
	"",
	"export function loginUrl(): string {",
	'  return "/login";',
	"}",
	"",
].join("\n");

const FILE_AFTER = [
	'import { session } from "./session";',
	'import { isSameSite } from "./url";',
	"",
	"export function loginUrl(from: Location): string {",
	"  const next = from.pathname + from.search;",
	'  if (next === "/") return "/login";',
	"  return `/login?next=${encodeURIComponent(next)}`;",
	"}",
	"",
].join("\n");

const FILE_PATCH = [
	`diff --git a/${FILE_PATH} b/${FILE_PATH}`,
	"index 1111111..2222222 100644",
	`--- a/${FILE_PATH}`,
	`+++ b/${FILE_PATH}`,
	"@@ -1,5 +1,8 @@",
	' import { session } from "./session";',
	'+import { isSameSite } from "./url";',
	" ",
	"-export function loginUrl(): string {",
	'-  return "/login";',
	"+export function loginUrl(from: Location): string {",
	"+  const next = from.pathname + from.search;",
	'+  if (next === "/") return "/login";',
	"+  return `/login?next=${encodeURIComponent(next)}`;",
	" }",
	"",
].join("\n");

function quietEventStream(route: Route) {
	return route.fulfill({
		status: 200,
		headers: { "content-type": "text/event-stream" },
		body: "retry: 600000\n: connected\n\n",
	});
}

function makePrPayload(state: "open" | "merged" = "open", failing = true) {
	return {
		prs: [
			{
				number: 142,
				title: "Fix login redirect",
				state,
				provider: "github",
				repo: "org/ao-demo",
				url: PR_URL,
				htmlUrl: PR_URL,
				author: "alice",
				headSha: "abc123",
				sourceBranch: "fix/login-redirect",
				targetBranch: "main",
				additions: 9,
				deletions: 2,
				changedFiles: 1,
				commitCount: 2,
				createdAt: "2026-12-17T09:12:00.000Z",
				stateChangedAt: state === "merged" ? "2026-12-17T10:03:00.000Z" : undefined,
				updatedAt: "2026-12-17T10:03:00.000Z",
				detailsObservedAt: "2026-12-17T10:03:00.000Z",
				ci: failing
					? {
							state: "failing",
							autoInjectCI: true,
							checks: [
								{ name: "e2e (chromium)", status: "failed", url: "https://github.com/org/ao-demo/actions/runs/7" },
								{ name: "e2e (webkit)", status: "in_progress", url: "https://github.com/org/ao-demo/actions/runs/6" },
								{ name: "lint", status: "passed" },
								{ name: "typecheck", status: "passed" },
								{ name: "unit (node 22)", status: "passed" },
								{ name: "build", status: "passed" },
								{ name: "CodeQL", status: "passed" },
							],
							failingChecks: [
								{
									name: "e2e (chromium)",
									status: "failed",
									conclusion: "failure",
									url: "https://github.com/org/ao-demo/actions/runs/7",
								},
							],
						}
					: {
							state: "passing",
							autoInjectCI: true,
							checks: [{ name: "lint", status: "passed" }],
							failingChecks: [],
						},
				review: {
					decision: state === "merged" ? "approved" : "review_required",
					reviews: [],
					hasUnresolvedHumanComments: false,
					unresolvedBy: [],
				},
				mergeability: {
					prUrl: PR_URL,
					state: failing ? "blocked" : "clean",
					reasons: failing ? ["checks"] : [],
				},
			},
		],
		linkedPrs: [],
	};
}

function makeConversation(options: {
	sessionId?: string;
	running?: boolean;
	question?: boolean;
	approval?: boolean;
	withChangedFile?: boolean;
} = {}) {
	const id = options.sessionId ?? SESSION_ID;
	const activities: Record<string, unknown>[] = [];
	if (options.withChangedFile) {
		activities.push({
			kind: "activity",
			id: "act-edit-1",
			turnId: "turn-1",
			sequence: 2,
			revision: 1,
			activityKind: "file_change",
			status: "completed",
			summary: `Edited ${FILE_PATH}`,
			detail: {
				changes: [{ path: FILE_PATH, status: "modified", additions: 9, deletions: 2 }],
			},
			createdAt: NOW,
		});
	}
	if (options.question) {
		activities.push({
			kind: "activity",
			id: "act-question-1",
			turnId: "turn-1",
			sequence: 4,
			revision: 1,
			activityKind: "user_input",
			status: "pending",
			summary: "Where should people land after they sign in again?",
			requestId: "req-question-1",
			detail: {
				inputMode: "form",
				message: "Where should people land after they sign in again?",
				schema: {
					type: "object",
					required: ["landing"],
					properties: {
						landing: {
							type: "string",
							title: "Landing route",
							oneOf: [
								{ const: "previous", title: "The page they were on", description: "Keep ?next= path" },
								{ const: "dashboard", title: "Always the dashboard", description: "Simpler redirect" },
							],
						},
					},
				},
			},
			createdAt: NOW,
		});
	}
	if (options.approval) {
		activities.push({
			kind: "activity",
			id: "act-approval-1",
			turnId: "turn-1",
			sequence: 5,
			revision: 1,
			activityKind: "approval",
			status: "pending",
			summary: "npx playwright test login",
			requestId: "req-approval-1",
			detail: {
				command: "npx playwright test login",
				reason: "Run login regression check",
				decisions: [
					{ id: "allow_once", label: "Allow once", kind: "allow_once" },
					{ id: "reject_once", label: "Deny", kind: "reject_once" },
				],
			},
			createdAt: NOW,
		});
	}

	const hasRunningTurn = Boolean(options.running || options.question || options.approval);
	const separateRunningTurn = Boolean(options.running && options.withChangedFile);
	const turns: Record<string, unknown>[] = separateRunningTurn
		? [
				{
					id: "turn-1",
					state: "completed",
					requestedAt: NOW,
					startedAt: NOW,
					completedAt: NOW,
					diff: {
						files: [{ path: FILE_PATH, status: "modified", additions: 9, deletions: 2 }],
					},
				},
				{
					id: "turn-2",
					state: "running",
					requestedAt: NOW,
					startedAt: NOW,
				},
			]
		: [
				{
					id: "turn-1",
					state: hasRunningTurn ? "running" : "completed",
					requestedAt: NOW,
					startedAt: NOW,
					...(!hasRunningTurn ? { completedAt: NOW } : {}),
					...(options.withChangedFile
						? {
								diff: {
									files: [{ path: FILE_PATH, status: "modified", additions: 9, deletions: 2 }],
								},
							}
						: {}),
				},
			];
	return {
		conversationId: `conv-${id}`,
		sessionId: id,
		harness: "claude-code",
		mode: "chat",
		controller: hasRunningTurn ? "busy" : "ready",
		settings: { model: "opus-5.5" },
		oldestSequence: 1,
		latestSequence: 6,
		hasMoreBefore: false,
		turns,
		messages: [
			{
				kind: "message",
				id: "msg-user-1",
				turnId: "turn-1",
				sequence: 1,
				revision: 0,
				role: "user",
				origin: "human",
				text: "When a session expires we land on /login and lose the page we were on.",
				streaming: false,
				createdAt: NOW,
			},
			{
				kind: "message",
				id: "msg-assistant-1",
				turnId: "turn-1",
				sequence: 3,
				revision: 0,
				role: "assistant",
				origin: "provider",
				text: "I updated `src/auth/redirect.ts` to keep the same-origin path in `next`.",
				streaming: false,
				createdAt: NOW,
			},
		],
		activities,
	};
}

async function stubSessionFilesRoutes(page: Page, sessionId: string) {
	const file = {
		path: FILE_PATH,
		status: "modified",
		additions: 9,
		deletions: 2,
		size: FILE_AFTER.length,
		binary: false,
		editable: true,
		fileFingerprint: "fp-1",
	};
	await page.route(`**/api/v1/sessions/${sessionId}/workspace/**`, async (route) => {
		if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
		const url = new URL(route.request().url());
		const endpoint = url.pathname.replace(`/api/v1/sessions/${sessionId}`, "");
		if (endpoint === "/workspace/files") return route.fulfill({ json: { files: [file], truncated: false } });
		if (endpoint === "/workspace/paths") return route.fulfill({ json: { paths: [FILE_PATH] } });
		if (endpoint === "/workspace/manifest") {
			return route.fulfill({
				json: {
					sessionId,
					workspaceVersion: "v1",
					files: [file],
					sections: { committed: [], staged: [], unstaged: [file], untracked: [] },
					commits: [],
					summary: { additions: 9, deletions: 2, files: 1 },
					truncated: false,
				},
			});
		}
		if (endpoint === "/workspace/diffs") {
			return route.fulfill({
				json: {
					sessionId,
					workspaceVersion: "v1",
					groups: [{ repository: "", patch: FILE_PATCH, truncated: false, includedPaths: [FILE_PATH], deferred: [] }],
				},
			});
		}
		if (endpoint === "/workspace/file") {
			return route.fulfill({
				json: {
					sessionId,
					path: FILE_PATH,
					status: "modified",
					additions: 9,
					deletions: 2,
					size: FILE_AFTER.length,
					binary: false,
					deleted: false,
					content: FILE_AFTER,
					contentTruncated: false,
					diff: FILE_PATCH,
					diffTruncated: false,
					editable: true,
					fileFingerprint: "fp-1",
					workspaceVersion: "v1",
				},
			});
		}
		if (endpoint === "/workspace/file/revision") {
			const side = url.searchParams.get("side") === "before" ? "before" : "after";
			const content = side === "before" ? FILE_BEFORE : FILE_AFTER;
			return route.fulfill({
				json: {
					sessionId,
					path: FILE_PATH,
					side,
					binary: false,
					content,
					exists: true,
					size: content.length,
					truncated: false,
					workspaceVersion: "v1",
					revision: side,
				},
			});
		}
		if (endpoint === "/workspace/history") {
			return route.fulfill({ json: { sessionId, commits: [] } });
		}
		return route.fulfill({ json: {} });
	});
}

test.describe("Session family", () => {
	test("Chat session shows Bridge header, Review changes, Summary timeline, and stops a running turn on first Escape before going back", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		let turnRunning = true;
		let interruptCalls = 0;

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.theme", "dark");
			localStorage.setItem("ao.windowMaterial", "glass");
			localStorage.setItem("ao.windowTranslucency", "true");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});

		await installFakeAgent(page, {
			projectId: PROJECT_ID,
			projectName: PROJECT_ID,
			expandProject: true,
			platform: "MacIntel",
			workers: [
				{
					id: SESSION_ID,
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});

		await stubSessionFilesRoutes(page, SESSION_ID);
		await page.route(`**/api/v1/sessions/${SESSION_ID}/**`, async (route) => {
			if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.endsWith("/conversation/interrupt") && route.request().method() === "POST") {
				interruptCalls += 1;
				turnRunning = false;
				return route.fulfill({ json: { status: "ok" } });
			}
			if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
				return route.fulfill({ json: makeConversation({ running: turnRunning, withChangedFile: true }) });
			}
			if (pathname.endsWith("/pr") || pathname.includes("/pr/details")) {
				return route.fulfill({ json: makePrPayload("open", true) });
			}
			if (pathname.endsWith("/conversation/models")) return route.fulfill({ json: { models: [], selected: {} } });
			if (pathname.endsWith("/conversation/skills")) return route.fulfill({ json: { skills: [] } });
			if (pathname.endsWith("/interface-transition")) return route.fulfill({ json: { supported: true, targetMode: "tui" } });
			return route.fallback();
		});

		await page.goto(`/#/projects/${PROJECT_ID}`);
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Open the session from the project Board card so router history points back to the Board.
		await page.locator('[data-slot="board-card"]').filter({ hasText: "Fix login redirect" }).first().click();
		await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}/sessions/${SESSION_ID}$`));
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("ao-demo");
		await expect(page.getByTestId("session-header-title")).toHaveText("Fix login redirect");
		await expect(page.getByTestId("session-header-model")).toHaveText("opus-5.5");
		await expect(page.getByTestId("session-header-branch")).toHaveText("fix/login-redirect");
		await expect(page.getByTestId("session-header-status")).toContainText("Working");
		await expect(page.getByRole("button", { name: "Review changes" })).toBeVisible({ timeout: 15_000 });

		// Glass material applies to the document while chat stays legible.
		await expect(page.locator("html")).toHaveAttribute("data-bhq", "1");
		await expect(page.locator("html")).toHaveAttribute("data-bhq-material", "glass");

		// Details Summary shows the Timeline with "Created worktree".
		const inspector = await openDetails(page);
		await expect(inspector.getByText("Created worktree")).toBeVisible({ timeout: 10_000 });

		// Wait for the running composer stop control, then blur the composer so Escape runs at the session page level.
		await expect(page.locator('[data-telemetry-id="composer.stop"]')).toBeVisible();
		await page.getByTestId("session-header-title").click();
		await expect(page.locator('[data-slot="hover-card-content"]')).toHaveCount(0);

		// First Escape stops the running turn and keeps us on the session.
		await page.keyboard.press("Escape");
		await expect.poll(() => interruptCalls).toBe(1);
		await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}/sessions/${SESSION_ID}$`));
		await expect(page.locator('[data-telemetry-id="composer.stop"]')).toHaveCount(0);

		// Second Escape navigates back to the project Board.
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}$`));
	});

	test("Terminal session keeps terminal plate strictly opaque under Glass, disables Open in menu, and enables splits with Developer mode off", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.theme", "dark");
			localStorage.setItem("ao.windowMaterial", "glass");
			localStorage.setItem("ao.windowTranslucency", "true");
			localStorage.setItem("ao.developerMode", "false");
			localStorage.setItem("ao.splitPanes", "false");
		});

		await installFakeAgent(page, {
			projectId: PROJECT_ID,
			projectName: PROJECT_ID,
			expandProject: true,
			platform: "MacIntel",
			workers: [
				{
					id: TERMINAL_ID,
					title: "Add CSV export",
					mode: "tui",
					provider: "claude-code",
					branch: "feat/csv-export",
					status: "working",
					activity: "active",
				},
			],
		});

		await page.route(`**/api/v1/sessions/${TERMINAL_ID}/**`, (route) => {
			if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
			if (route.request().url().endsWith("/interface-transition")) {
				return route.fulfill({ json: { supported: true, targetMode: "chat" } });
			}
			return route.fulfill({ json: {} });
		});

		await page.goto(`/#/projects/${PROJECT_ID}/sessions/${TERMINAL_ID}`);
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("session-mode-terminal")).toHaveAttribute("aria-pressed", "true");

		// Session menu keeps Open disabled with tooltip "You’re on this session".
		await page.getByTestId("session-header-menu-trigger").click();
		const openItem = page.getByRole("menuitem", { name: "Open", exact: true });
		await expect(openItem).toHaveAttribute("data-disabled", "");
		await expect(openItem).toHaveAttribute("title", "You’re on this session");
		await page.keyboard.press("Escape");

		// Terminal plate MUST stay strictly opaque --bhq-code (#060c14 = rgb(6, 12, 20)) even under Glass.
		const terminalHost = page.locator('[data-slot="terminal-host"]').first();
		await expect(terminalHost).toBeVisible({ timeout: 15_000 });
		const terminalStyles = await terminalHost.evaluate((el) => {
			const cs = getComputedStyle(el);
			return {
				backgroundColor: cs.backgroundColor,
				backdropFilter: cs.backdropFilter,
			};
		});
		expect(terminalStyles.backgroundColor).toBe("rgb(6, 12, 20)");
		expect(terminalStyles.backdropFilter).toBe("none");

		// With Developer mode OFF, Cmd+D splits right and Cmd+Shift+D splits down.
		await expect(page.locator("[data-split-pane]")).toHaveCount(1);
		await page.keyboard.press("Meta+d");
		await expect(page.locator("[data-split-pane]")).toHaveCount(2, { timeout: 10_000 });
		await page.keyboard.press("Meta+Shift+d");
		await expect(page.locator("[data-split-pane]")).toHaveCount(3, { timeout: 10_000 });
	});

	test("Question and Approval docks use amber Needs you framing, never overlap composer, and update Needs you counts", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		let questionPending = true;
		let approvalPending = false;
		const resolvedInputs: Array<{ requestId: string; body: unknown }> = [];
		const resolvedApprovals: Array<{ requestId: string; body: unknown }> = [];

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});

		await installFakeAgent(page, {
			projectId: PROJECT_ID,
			projectName: PROJECT_ID,
			expandProject: true,
			platform: "MacIntel",
			workers: [
				{
					id: SESSION_ID,
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "needs_input",
					activity: "waiting_input",
				},
			],
		});

		await page.route(`**/api/v1/sessions/${SESSION_ID}/**`, async (route) => {
			if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.includes("/conversation/inputs/") && pathname.endsWith("/resolve") && route.request().method() === "POST") {
				const requestId = pathname.split("/conversation/inputs/")[1]?.split("/")[0] ?? "";
				resolvedInputs.push({ requestId, body: route.request().postDataJSON() });
				questionPending = false;
				approvalPending = true;
				return route.fulfill({ json: { status: "ok" } });
			}
			if (pathname.includes("/conversation/approvals/") && pathname.endsWith("/resolve") && route.request().method() === "POST") {
				const requestId = pathname.split("/conversation/approvals/")[1]?.split("/")[0] ?? "";
				resolvedApprovals.push({ requestId, body: route.request().postDataJSON() });
				approvalPending = false;
				return route.fulfill({ json: { status: "ok" } });
			}
			if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
				return route.fulfill({
					json: makeConversation({ question: questionPending, approval: approvalPending }),
				});
			}
			if (pathname.endsWith("/conversation/models")) return route.fulfill({ json: { models: [], selected: {} } });
			if (pathname.endsWith("/conversation/skills")) return route.fulfill({ json: { skills: [] } });
			if (pathname.endsWith("/workspace/files")) return route.fulfill({ json: { files: [], truncated: false } });
			if (pathname.endsWith("/interface-transition")) return route.fulfill({ json: { supported: true, targetMode: "tui" } });
			return route.fulfill({ json: {} });
		});

		await page.goto(`/#/projects/${PROJECT_ID}/sessions/${SESSION_ID}`);
		const dock = page.getByTestId("elicitation-dock");
		await expect(dock).toBeVisible({ timeout: 15_000 });
		await expect(dock).toHaveAttribute("data-bhq-question-dock", "true");

		// Needs you count matches across sidebar and strip, and session header reads "Needs you".
		await expect(page.getByTestId("session-header-status")).toContainText("Needs you");
		const readCount = async (testId: string) => {
			const text = (await page.getByTestId(testId).textContent()) ?? "";
			return Number(text.match(/\d+/)?.[0] ?? "0");
		};
		await expect
			.poll(async () => {
				const strip = await readCount("shell-strip-needs-you");
				const sidebar = await readCount("shell-menu-needs");
				return strip >= 1 && strip === sidebar ? strip : -1;
			})
			.toBeGreaterThanOrEqual(1);
		const initialNeedsCount = await readCount("shell-strip-needs-you");

		// Question dock MUST sit cleanly above the composer and NEVER overlap it.
		const composer = page.locator("form.cursor-chat-composer").first();
		await expect(composer).toBeVisible();
		const [dockBox, composerBox] = await Promise.all([dock.boundingBox(), composer.boundingBox()]);
		expect(dockBox).not.toBeNull();
		expect(composerBox).not.toBeNull();
		expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(composerBox!.y + 1);

		const sendAnswer = dock.getByRole("button", { name: "Send answer" });
		await expect(sendAnswer).toHaveAttribute("data-bhq-tone", "warn");
		await dock.getByRole("radio", { name: /The page they were on/ }).click();
		await sendAnswer.click();

		await expect.poll(() => resolvedInputs.length).toBe(1);
		expect(resolvedInputs[0]).toMatchObject({
			requestId: "req-question-1",
			body: { action: "accept", content: { landing: "previous" } },
		});

		// Workspace transitions out of waiting_input -> Needs you counts drop by 1 everywhere.
		await page.evaluate((id) => {
			window.__aoFakeAgent?.setStatus(id, "working", "active");
		}, SESSION_ID);
		const expectedAfterCount = initialNeedsCount - 1;
		if (expectedAfterCount === 0) {
			await expect(page.getByTestId("shell-strip-needs-you")).toHaveCount(0);
		} else {
			await expect(page.getByTestId("shell-strip-needs-you")).toContainText(String(expectedAfterCount));
			await expect(page.getByTestId("shell-menu-needs")).toContainText(String(expectedAfterCount));
		}
		await expect(page.getByTestId("session-header-status")).toContainText("Working");

		// ApprovalCard renders with amber framing and clear Allow / Deny flow.
		const approvalCard = page.getByRole("group", { name: "Approval request req-approval-1" });
		await expect(approvalCard).toBeVisible({ timeout: 15_000 });
		await expect(approvalCard).toHaveAttribute("data-bhq-approval-card", "true");
		const allowBtn = approvalCard.getByRole("button", { name: /Allow/ });
		await expect(allowBtn).toHaveAttribute("data-bhq-tone", "warn");
		await allowBtn.click();
		await expect.poll(() => resolvedApprovals.length).toBe(1);
		expect(resolvedApprovals[0]).toMatchObject({
			requestId: "req-approval-1",
			body: { decisionId: "allow_once" },
		});
	});

	test("Details Files tab shows diff, Esc closes maximized Files first, and Checks tab manages CI failures", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
		});

		await installFakeAgent(page, {
			projectId: PROJECT_ID,
			projectName: PROJECT_ID,
			expandProject: true,
			platform: "MacIntel",
			workers: [
				{
					id: SESSION_ID,
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});

		await stubSessionFilesRoutes(page, SESSION_ID);
		await page.route(`**/api/v1/sessions/${SESSION_ID}/**`, async (route) => {
			if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
				return route.fulfill({ json: makeConversation({ withChangedFile: true }) });
			}
			if (pathname.endsWith("/pr") || pathname.includes("/pr/details")) {
				return route.fulfill({ json: makePrPayload("open", true) });
			}
			if (pathname.endsWith("/conversation/models")) return route.fulfill({ json: { models: [], selected: {} } });
			if (pathname.endsWith("/conversation/skills")) return route.fulfill({ json: { skills: [] } });
			if (pathname.endsWith("/interface-transition")) return route.fulfill({ json: { supported: true, targetMode: "tui" } });
			return route.fallback();
		});

		await page.goto(`/#/projects/${PROJECT_ID}`);
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });
		await page.locator('[data-slot="board-card"]').filter({ hasText: "Fix login redirect" }).first().click();
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });

		// Open Details and verify Checks failing dot + Files tab diff.
		const inspector = await openDetails(page);
		await expect(inspector.getByTestId("details-checks-failed-dot")).toBeVisible({ timeout: 10_000 });

		await inspector.getByRole("tab", { name: "Files", exact: true }).click();
		await expect(inspector.getByText("redirect.ts").first()).toBeVisible({ timeout: 10_000 });
		await expect(inspector.getByText(/encodeURIComponent/).first()).toBeVisible({ timeout: 10_000 });

		// Maximize Files overlay -> Escape closes maximized Files FIRST while staying on the session.
		const maximizeBtn = inspector.getByRole("button", { name: "Maximize" });
		if (await maximizeBtn.isVisible().catch(() => false)) {
			await maximizeBtn.click();
			const popout = page.getByTestId("files-popout-topbar");
			await expect(popout).toBeVisible({ timeout: 10_000 });
			await page.keyboard.press("Escape");
			await expect(popout).toHaveCount(0);
			await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}/sessions/${SESSION_ID}$`));
		}

		// Switch to Checks tab: failed checks first, folds, Fix failing checks toggle, PR link.
		await inspector.getByRole("tab", { name: /Checks/ }).click();
		const checksTab = inspector.getByTestId("details-checks-tab");
		await expect(checksTab).toBeVisible();
		await expect(checksTab.getByTestId("details-checks-banner")).toContainText("Checks failed");
		await expect(checksTab.getByTestId("details-checks-tally")).toHaveText("5 of 7 passed");
		await expect(checksTab.getByTestId("details-checks-failed-list")).toContainText("e2e (chromium)");

		const autoFixSwitch = checksTab.getByRole("switch", { name: "Fix failing checks" });
		await expect(autoFixSwitch).toHaveAttribute("aria-checked", "true");
		await expect(checksTab.getByText("sent to this session")).toBeVisible();
		await autoFixSwitch.click();
		await expect(autoFixSwitch).toHaveAttribute("aria-checked", "false");
		await expect(checksTab.getByText("sent to this session")).toHaveCount(0);

		await checksTab.getByTestId("details-checks-open-pr").click();
		await expect(inspector.getByRole("tab", { name: "Pull request" })).toHaveAttribute("aria-selected", "true");
	});

	test("Archived session stays on screen when archived while open, hides composer, keeps Details/breadcrumb, and runs Restore / Delete / Back to board", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		let restoreCalls = 0;
		let deleteCalls = 0;

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
		});

		await installFakeAgent(page, {
			projectId: PROJECT_ID,
			projectName: PROJECT_ID,
			expandProject: true,
			platform: "MacIntel",
			workers: [
				{
					id: SESSION_ID,
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "working",
					activity: "active",
				},
			],
		});

		// Wrap fake agent snapshot so we can transition the open session to merged + archived live.
		await page.addInitScript((sessionId) => {
			const agent = window.__aoFakeAgent as unknown as {
				snapshot: () => Array<{ id: string; sessions: Array<Record<string, unknown>> }>;
				setStatus: (id: string, status: string, activity?: string) => void;
				archiveOnMerge?: () => void;
			};
			let archived = false;
			const origSnapshot = agent.snapshot.bind(agent);
			agent.snapshot = () => {
				const workspaces = origSnapshot();
				for (const ws of workspaces) {
					for (const sess of ws.sessions) {
						if (sess.id !== sessionId) continue;
						sess.terminateOnPrMerge = true;
						if (archived) {
							sess.isTerminated = true;
							sess.status = "terminated";
							sess.kanbanColumn = "archive";
							sess.activity = { state: "exited", lastActivityAt: "2026-12-17T10:03:00.000Z" };
							sess.updatedAt = "2026-12-17T10:03:00.000Z";
							sess.prs = [
								{
									number: 142,
									url: "https://github.com/org/ao-demo/pull/142",
									state: "merged",
									ci: "passing",
									review: "approved",
									mergeability: "clean",
									reviewComments: false,
									updatedAt: "2026-12-17T10:03:00.000Z",
								},
							];
						} else {
							sess.prs = [
								{
									number: 142,
									url: "https://github.com/org/ao-demo/pull/142",
									state: "open",
									ci: "passing",
									review: "none",
									mergeability: "clean",
									reviewComments: false,
									updatedAt: "2026-12-17T10:00:00.000Z",
								},
							];
						}
					}
				}
				return workspaces;
			};
			agent.archiveOnMerge = () => {
				archived = true;
				agent.setStatus(sessionId, "terminated", "exited");
			};
		}, SESSION_ID);

		await stubSessionFilesRoutes(page, SESSION_ID);
		await page.route(`**/api/v1/sessions/${SESSION_ID}**`, async (route) => {
			if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
			const url = new URL(route.request().url());
			const pathname = url.pathname;
			if (pathname === `/api/v1/sessions/${SESSION_ID}/restore` && route.request().method() === "POST") {
				restoreCalls += 1;
				return route.fulfill({ json: { status: "ok", restoreMode: "native" } });
			}
			if (pathname === `/api/v1/sessions/${SESSION_ID}` && route.request().method() === "DELETE") {
				deleteCalls += 1;
				return route.fulfill({ json: { status: "ok" } });
			}
			if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
				return route.fulfill({ json: makeConversation() });
			}
			if (pathname.endsWith("/pr") || pathname.includes("/pr/details")) {
				return route.fulfill({ json: makePrPayload("merged", false) });
			}
			if (pathname.endsWith("/conversation/models")) return route.fulfill({ json: { models: [], selected: {} } });
			if (pathname.endsWith("/conversation/skills")) return route.fulfill({ json: { skills: [] } });
			if (pathname.endsWith("/interface-transition")) return route.fulfill({ json: { supported: true, targetMode: "tui" } });
			return route.fallback();
		});

		await page.goto(`/#/projects/${PROJECT_ID}/sessions/${SESSION_ID}`);
		await expect(page.getByTestId("shell-session-header")).toBeVisible({ timeout: 15_000 });
		await expect(page.locator(`[data-session-row="${SESSION_ID}"]`)).toBeVisible();
		await expect(page.getByTestId("shell-strip-running")).toContainText("1 running");
		await expect(page.locator('[aria-label="Message the agent"]')).toBeVisible();

		// Trigger live archive-on-merge while the session stays open.
		await page.evaluate(() => {
			(window.__aoFakeAgent as unknown as { archiveOnMerge?: () => void })?.archiveOnMerge?.();
		});

		// Page stays on screen, marked Archived, with banner, hidden composer, and updated sidebar/strip.
		await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}/sessions/${SESSION_ID}$`));
		await expect(page.getByTestId("session-header-status")).toHaveText("Archived", { timeout: 10_000 });
		const banner = page.getByTestId("session-archived-banner");
		await expect(banner).toBeVisible();
		await expect(banner.getByTestId("session-archived-banner-message")).toHaveText("Archived when #142 merged");
		await expect(banner.getByTestId("session-archived-readonly-hint")).toContainText(
			"Archived sessions are read-only. Restore to keep working.",
		);
		await expect(page.locator('[aria-label="Message the agent"]')).toBeHidden();
		await expect(page.locator(`[data-session-row="${SESSION_ID}"]`)).toHaveCount(0);
		await expect(page.getByTestId("shell-strip-running")).toContainText("0 running");

		// Breadcrumb and Details Summary (with Merged PR #142 & Archived timeline row) remain accessible.
		await expect(page.getByTestId("session-crumb-parent")).toHaveText("ao-demo");
		const inspector = await openDetails(page);
		await expect(inspector.getByText("Archived").first()).toBeVisible({ timeout: 10_000 });
		await expect(inspector.getByRole("link", { name: "Merged PR #142" })).toBeVisible();

		// Restore action invokes the restore endpoint once.
		await banner.getByTestId("session-archived-restore").click();
		await expect.poll(() => restoreCalls).toBe(1);

		// Back to board navigates to the project's Board tab.
		await banner.getByTestId("session-archived-back-to-board").click();
		await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}$`));

		// Re-open the archived session and verify Delete confirms and navigates to Board.
		await page.goto(`/#/projects/${PROJECT_ID}/sessions/${SESSION_ID}`);
		await expect(page.getByTestId("session-archived-banner")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("session-archived-delete").click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Confirm, delete session permanently" }).click();
		await expect.poll(() => deleteCalls).toBe(1);
		await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT_ID}$`));
	});

	test("preserves upstream question Continue label, archived composer, and split-pane gate when shell is off", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "0");
			localStorage.setItem("ao.developerMode", "false");
			localStorage.setItem("ao.splitPanes", "false");
		});

		await installFakeAgent(page, {
			projectId: PROJECT_ID,
			projectName: PROJECT_ID,
			expandProject: true,
			platform: "MacIntel",
			workers: [
				{
					id: SESSION_ID,
					title: "Fix login redirect",
					mode: "chat",
					provider: "claude-code",
					branch: "fix/login-redirect",
					status: "needs_input",
					activity: "waiting_input",
				},
				{
					id: TERMINAL_ID,
					title: "Add CSV export",
					mode: "tui",
					provider: "claude-code",
					branch: "feat/csv-export",
					status: "working",
					activity: "active",
				},
			],
		});

		await page.route(`**/api/v1/sessions/${SESSION_ID}/**`, (route) => {
			if (route.request().headers().accept?.includes("text/event-stream")) return quietEventStream(route);
			const pathname = new URL(route.request().url()).pathname;
			if (pathname.endsWith("/conversation") && route.request().method() === "GET") {
				return route.fulfill({ json: makeConversation({ question: true }) });
			}
			if (pathname.endsWith("/conversation/models")) return route.fulfill({ json: { models: [], selected: {} } });
			if (pathname.endsWith("/conversation/skills")) return route.fulfill({ json: { skills: [] } });
			if (pathname.endsWith("/workspace/files")) return route.fulfill({ json: { files: [], truncated: false } });
			return route.fulfill({ json: {} });
		});

		await page.goto(`/#/projects/${PROJECT_ID}/sessions/${SESSION_ID}`);
		const dock = page.getByTestId("elicitation-dock");
		await expect(dock).toBeVisible({ timeout: 15_000 });
		await expect(dock).not.toHaveAttribute("data-bhq-question-dock");
		await expect(dock.getByRole("button", { name: "Continue" })).toBeVisible();
		await expect(page.getByTestId("shell-session-header")).toHaveCount(0);
		await expect(page.getByTestId("session-archived-banner")).toHaveCount(0);

		// Splits remain gated off in Terminal mode when Developer mode is off and shell is off.
		await page.goto(`/#/projects/${PROJECT_ID}/sessions/${TERMINAL_ID}`);
		await expect(page.getByTestId("session-detail")).toBeVisible({ timeout: 15_000 });
		await expect(page.locator("[data-split-pane]")).toHaveCount(1);
		await page.keyboard.press("Meta+d");
		await page.waitForTimeout(300);
		await expect(page.locator("[data-split-pane]")).toHaveCount(1);
	});
});
