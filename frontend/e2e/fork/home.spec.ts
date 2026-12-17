import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

const NOW = "2026-12-17T18:00:00.000Z";

interface FakeSessionOverride {
	id: string;
	title: string;
	provider?: string;
	status?: string;
	displayStatus?: string;
	kanbanColumn?: string;
	autoInjectCI?: boolean;
	activity?: { state: string; lastActivityAt: string };
	updatedAt?: string;
	lastInteractionAt?: string;
}

async function setupPopulatedHome(page: Page) {
	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

	await page.addInitScript(
		({ now }) => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
			localStorage.setItem("ao.plans", "1");
			localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));

			const makeSession = (projectId: string, projectName: string, overrides: FakeSessionOverride) => ({
				workspaceId: projectId,
				workspaceName: projectName,
				provider: overrides.provider ?? "claude-code",
				kind: "worker",
				mode: "chat",
				branch: `feat/${overrides.id}`,
				status: overrides.status ?? "idle",
				displayStatus: overrides.displayStatus,
				kanbanColumn: overrides.kanbanColumn,
				autoInjectCI: overrides.autoInjectCI,
				activity: overrides.activity,
				createdAt: now,
				updatedAt: overrides.updatedAt ?? now,
				lastInteractionAt: overrides.lastInteractionAt ?? overrides.updatedAt ?? now,
				prs: [],
				id: overrides.id,
				title: overrides.title,
			});

			const state = {
				workspaces: [
					{
						id: "ao-demo",
						name: "ao-demo",
						kind: "single_repo",
						path: "/repos/ao-demo",
						type: "main",
						orchestratorAgent: "claude-code",
						sessions: [
							makeSession("ao-demo", "ao-demo", {
								id: "s-ci-off",
								title: "Cache user avatars",
								provider: "codex",
								status: "ci_failed",
								displayStatus: "CI failing",
								kanbanColumn: "needs_review",
								autoInjectCI: false,
								updatedAt: "2026-12-17T17:26:00.000Z",
							}),
							makeSession("ao-demo", "ao-demo", {
								id: "s-review",
								title: "Tidy the settings page",
								provider: "claude-code",
								status: "review_pending",
								displayStatus: "Awaiting review",
								kanbanColumn: "needs_review",
								updatedAt: "2026-12-17T17:08:00.000Z",
							}),
							makeSession("ao-demo", "ao-demo", {
								id: "ao-demo-1",
								title: "Fix login redirect",
								provider: "claude-code",
								status: "working",
								activity: { state: "active", lastActivityAt: now },
								lastInteractionAt: "2026-12-17T17:58:00.000Z",
							}),
							makeSession("ao-demo", "ao-demo", {
								id: "ao-demo-plain",
								title: "Rewrite the quick start",
								provider: "codex",
								status: "working",
								activity: { state: "active", lastActivityAt: now },
								lastInteractionAt: "2026-12-17T17:49:00.000Z",
							}),
						],
					},
					{
						id: "billing-api",
						name: "billing-api",
						kind: "single_repo",
						path: "/repos/billing-api",
						type: "main",
						orchestratorAgent: "claude-code",
						sessions: [
							makeSession("billing-api", "billing-api", {
								id: "s-ask",
								title: "Migrate auth to sessions",
								provider: "claude-code",
								status: "needs_input",
								displayStatus: "Needs input",
								activity: { state: "waiting_input", lastActivityAt: now },
								updatedAt: "2026-12-17T17:55:00.000Z",
							}),
						],
					},
				],
			};

			const fake = window.__aoFakeAgent as
				| {
						snapshot: () => unknown[];
						setAutoInjectCI?: (sessionId: string, enabled: boolean) => void;
				  }
				| undefined;
			if (fake) {
				fake.snapshot = () => JSON.parse(JSON.stringify(state.workspaces));
				fake.setAutoInjectCI = (sessionId: string, enabled: boolean) => {
					for (const ws of state.workspaces) {
						for (const session of ws.sessions) {
							if (session.id === sessionId) {
								session.autoInjectCI = enabled;
							}
						}
					}
				};
			}
		},
		{ now: NOW },
	);

	await page.route("**/api/v1/plans**", (route) => {
		const url = new URL(route.request().url());
		if (url.pathname.endsWith("/events")) return route.abort();
		if (url.pathname === "/api/v1/plans") {
			return route.fulfill({
				json: {
					plans: [
						{
							id: "session.ao-demo-1",
							source: "session",
							sessionId: "ao-demo-1",
							projectId: "ao-demo",
							projectName: "ao-demo",
							title: "Fix login redirect",
							state: "running",
							done: 3,
							total: 7,
							stepStates: ["completed", "completed", "completed", "in_progress", "pending", "pending", "pending"],
							updatedAt: NOW,
							older: false,
						},
					],
				},
			});
		}
		return route.fulfill({ status: 404, json: {} });
	});

	await page.route("**/api/v1/sessions/s-ask/**", (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation")) {
			return route.fulfill({
				json: {
					conversationId: "conv-ask",
					sessionId: "s-ask",
					harness: "claude-code",
					mode: "chat",
					controller: "busy",
					settings: {},
					oldestSequence: 1,
					latestSequence: 2,
					hasMoreBefore: false,
					turns: [{ id: "turn-1", state: "running", requestedAt: NOW, startedAt: NOW }],
					messages: [
						{
							kind: "message",
							id: "msg-1",
							turnId: "turn-1",
							sequence: 1,
							revision: 0,
							role: "user",
							origin: "human",
							text: "Migrate auth to cookie sessions.",
							streaming: false,
							createdAt: NOW,
						},
					],
					activities: [
						{
							kind: "activity",
							id: "q-1",
							turnId: "turn-1",
							sequence: 2,
							revision: 1,
							activityKind: "user_input",
							status: "pending",
							summary: "Question",
							requestId: "req-1",
							createdAt: NOW,
							detail: {
								inputMode: "form",
								message: "Keep existing JWT cookies during rollout?",
								schema: {
									type: "object",
									required: ["choice"],
									properties: {
										choice: {
											type: "string",
											title: "Rollout",
											oneOf: [
												{ const: "dual", title: "Accept both during rollout" },
												{ const: "sessions", title: "Switch immediately" },
											],
										},
									},
								},
							},
						},
					],
				},
			});
		}
		return route.fulfill({ json: { models: [], selected: {}, skills: [], files: [], truncated: false } });
	});

	await page.route("**/api/v1/sessions/ao-demo-1/**", (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation")) {
			return route.fulfill({
				json: {
					conversationId: "conv-run",
					sessionId: "ao-demo-1",
					harness: "claude-code",
					mode: "chat",
					controller: "ready",
					settings: {},
					oldestSequence: 1,
					latestSequence: 1,
					hasMoreBefore: false,
					turns: [],
					messages: [],
					activities: [],
				},
			});
		}
		return route.fulfill({ json: { models: [], selected: {}, skills: [], files: [], truncated: false } });
	});

	await page.route("**/api/v1/sessions/s-review/**", (route) => {
		const pathname = new URL(route.request().url()).pathname;
		if (pathname.endsWith("/conversation")) {
			return route.fulfill({
				json: {
					conversationId: "conv-review",
					sessionId: "s-review",
					harness: "claude-code",
					mode: "chat",
					controller: "ready",
					settings: {},
					oldestSequence: 1,
					latestSequence: 1,
					hasMoreBefore: false,
					turns: [],
					messages: [],
					activities: [],
				},
			});
		}
		return route.fulfill({ json: { models: [], selected: {}, skills: [], files: [], truncated: false } });
	});
}

test.describe("Home and First run", () => {
	test("renders Needs you, Running with plan steps, Start tiles, and executes Fix checks, Review plan, and Answer", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupPopulatedHome(page);

		const patchedPayloads: Array<{ url: string; body: unknown }> = [];
		await page.route("**/api/v1/sessions/*/auto-inject-ci", async (route) => {
			const body = route.request().postDataJSON();
			patchedPayloads.push({ url: route.request().url(), body });
			await page.evaluate(() => {
				const fake = window.__aoFakeAgent as
					| { setAutoInjectCI?: (sessionId: string, enabled: boolean) => void }
					| undefined;
				fake?.setAutoInjectCI?.("s-ci-off", true);
			});
			await route.fulfill({ json: { status: "ok" } });
		});

		await page.goto("/#/");
		await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

		// Greeting and readout reflect running, needs you, and projects.
		await expect(page.getByTestId("shell-home-greeting")).toContainText(/Good (morning|afternoon|evening)/);
		await expect(page.getByTestId("shell-home-readout")).toContainText(/2 running · 5 need you · 2 projects/);

		// Needs you shows vocabulary reasons and exactly one primary filled action button.
		const needsSection = page.getByTestId("shell-home-needs-you");
		await expect(needsSection).toContainText("Plan needs your yes");
		await expect(needsSection).toContainText("Asked you a question");
		await expect(needsSection).toContainText("Checks failed, auto-fix off");
		await expect(needsSection).toContainText("Waiting for your review");

		const primaryButtons = needsSection.locator('[data-needs-you-action][data-variant="primary"]');
		await expect(primaryButtons).toHaveCount(1);
		await expect(primaryButtons.first()).toHaveText("Review plan");

		// Running shows step bar + step count only for the session that keeps a plan.
		const runningSection = page.getByTestId("shell-home-running");
		const plannedRow = runningSection.locator('[data-running-row="session:ao-demo-1"]');
		const plainRow = runningSection.locator('[data-running-row="session:ao-demo-plain"]');
		await expect(plannedRow).toContainText("step 4/7");
		await expect(plainRow).not.toContainText("step ");

		// Four Start tiles, no GitHub link, no Recent projects.
		const startSection = page.getByTestId("shell-home-start");
		for (const label of ["Import a repo", "Open a local folder", "Open a workspace", "Quick session"]) {
			await expect(startSection).toContainText(label);
		}
		await expect(page.getByText(/Star us/i)).toHaveCount(0);
		await expect(page.getByText(/Recent projects/i)).toHaveCount(0);

		// Fix checks enables auto-inject CI via PATCH and removes the row across Home, Sidebar, and Strip.
		await needsSection.getByRole("button", { name: "Fix checks" }).click();
		await expect.poll(() => patchedPayloads.length).toBe(1);
		expect(patchedPayloads[0]?.url).toContain("/api/v1/sessions/s-ci-off/auto-inject-ci");
		expect(patchedPayloads[0]?.body).toEqual({ autoInjectCI: true });
		await expect(needsSection).not.toContainText("Cache user avatars");
		await expect(page.getByTestId("shell-home-readout")).toContainText(/2 running · 4 need you · 2 projects/);
		await expect(page.getByTestId("shell-menu-needs")).toContainText("4");
		await expect(page.getByTestId("shell-strip-needs-you")).toContainText("4");

		// Review plan opens the crew session.
		await needsSection.getByRole("button", { name: "Review plan" }).first().click();
		await expect(page).toHaveURL(/#\/projects\/(ao-demo|billing-api)\/crew\?job=/);
		await expect(page.getByTestId("crew-room")).toBeVisible();

		// Return Home and verify Answer lands on the session with its question dock visible.
		await page.getByTestId("shell-menu-home").click();
		await expect(page.getByTestId("shell-home")).toBeVisible();
		await page.getByTestId("shell-home-needs-you").getByRole("button", { name: "Answer" }).click();
		await expect(page).toHaveURL(/#\/projects\/billing-api\/sessions\/s-ask$/);
		await expect(page.getByTestId("elicitation-dock")).toBeVisible({ timeout: 15_000 });
	});

	test("renders First run with no projects, hides Archive in sidebar, and opens New project from Import a repo", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.crew.autoplay", "0");
		});
		await installFakeAgent(page, { workers: [] });
		await page.addInitScript(() => {
			const fake = window.__aoFakeAgent as { snapshot?: () => unknown[] } | undefined;
			if (fake) fake.snapshot = () => [];
		});

		await page.goto("/#/");
		const firstRun = page.getByTestId("shell-home-first-run");
		await expect(firstRun).toBeVisible({ timeout: 15_000 });
		await expect(firstRun.getByRole("heading", { name: "Get started" })).toBeVisible();
		await expect(firstRun).toContainText("Add a project and your agents have something to build.");
		await expect(firstRun).toContainText("Drop to add project");
		await expect(page.getByTestId("shell-home-needs-you")).toHaveCount(0);
		await expect(page.getByTestId("shell-home-running")).toHaveCount(0);
		await expect(page.getByTestId("shell-quick-archive")).toHaveCount(0);
		await expect(page.getByText(/Star us/i)).toHaveCount(0);

		const importTile = page.getByTestId("shell-home-start-clone");
		await expect(importTile.locator('[data-bhq-panel]')).toHaveAttribute("data-bhq-tone", "on");

		// Clicking Import a repo opens the New project clone flow dialog.
		await importTile.click();
		await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
		await page.keyboard.press("Escape");

		// Clicking Quick session opens New session.
		await page.getByTestId("shell-home-start-quick").click();
		await expect(page).toHaveURL(/#\/new/);
	});

	test("keeps upstream HomePage when shell flag is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

		await page.goto("/#/");
		await expect(page.getByRole("heading", { name: "Jump back right in" })).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("shell-home")).toHaveCount(0);
	});
});
