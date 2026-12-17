import { expect, test, type Page } from "@playwright/test";
import { fakeCrew } from "../support/crew-studio";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

const NOW = "2026-12-17T10:00:00.000Z";

async function setupNeedsYouFixture(
	page: Page,
	options: {
		shell?: boolean;
		crew?: boolean;
		empty?: boolean;
	} = {},
) {
	const shell = options.shell ?? true;
	const crew = options.crew ?? true;
	const empty = options.empty ?? false;

	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

	await page.addInitScript(
		({ shellOn, crewOn, emptyQueue, now }) => {
			localStorage.setItem("ao.shell", shellOn ? "1" : "0");
			localStorage.setItem("ao.crew", crewOn ? "1" : "0");
			localStorage.setItem("ao.crew.autoplay", "0");

			const makeSession = (overrides: { id: string } & Record<string, unknown>): { id: string } & Record<string, unknown> => ({
				workspaceId: "ao-demo",
				workspaceName: "ao-demo",
				provider: "claude-code",
				kind: "worker",
				mode: "chat",
				branch: `feat/${overrides.id}`,
				status: "idle",
				createdAt: now,
				updatedAt: now,
				prs: [],
				...overrides,
			});

			const sessions = emptyQueue
				? [
						makeSession({
							id: "s-idle",
							title: "Done work",
							status: "idle",
						}),
						makeSession({
							id: "s-approved",
							title: "Approved ready PR",
							status: "approved",
							displayStatus: "Approved",
							kanbanColumn: "ready",
						}),
						makeSession({
							id: "s-changes-requested",
							title: "Address reviewer comments",
							status: "changes_requested",
							displayStatus: "Changes requested",
							kanbanColumn: "needs_review",
						}),
					]
				: [
						makeSession({
							id: "s-question",
							title: "Migrate auth to sessions",
							branch: "feat/auth-sessions",
							status: "needs_input",
							displayStatus: "Needs input",
							activity: { state: "waiting_input", lastActivityAt: now },
							updatedAt: "2026-12-17T09:57:00.000Z",
						}),
						makeSession({
							id: "s-ci-off",
							title: "Cache user avatars",
							branch: "fix/avatar-cache",
							status: "ci_failed",
							displayStatus: "CI failing",
							kanbanColumn: "needs_review",
							autoInjectCI: false,
							prs: [{ number: 209, url: "https://github.com/org/ao-demo/pull/209", state: "open" }],
							updatedAt: "2026-12-17T09:26:00.000Z",
						}),
						makeSession({
							id: "s-ci-on",
							title: "Auto-fixing CI failure",
							status: "ci_failed",
							displayStatus: "CI failing",
							kanbanColumn: "needs_review",
							autoInjectCI: true,
							updatedAt: "2026-12-17T09:20:00.000Z",
						}),
						makeSession({
							id: "s-changes-requested",
							title: "Address reviewer comments",
							status: "changes_requested",
							displayStatus: "Changes requested",
							kanbanColumn: "needs_review",
							updatedAt: "2026-12-17T09:15:00.000Z",
						}),
						makeSession({
							id: "s-approved",
							title: "Approved ready PR",
							status: "approved",
							displayStatus: "Approved",
							kanbanColumn: "ready",
							updatedAt: "2026-12-17T09:10:00.000Z",
						}),
						makeSession({
							id: "s-review",
							title: "Tidy the settings page",
							branch: "refactor/settings-copy",
							status: "review_pending",
							displayStatus: "Awaiting review",
							kanbanColumn: "needs_review",
							prs: [{ number: 207, url: "https://github.com/org/ao-demo/pull/207", state: "open" }],
							updatedAt: "2026-12-17T09:08:00.000Z",
						}),
					];

			const workspaces = [
				{
					id: "ao-demo",
					name: "ao-demo",
					kind: "single_repo",
					path: "/repos/ao-demo",
					type: "main",
					orchestratorAgent: "claude-code",
					sessions,
				},
			];

			const w = window as unknown as {
				__aoFakeAgent?: { snapshot: () => unknown[] };
				__bhqWorkspaces?: typeof workspaces;
				__bhqMutateSession?: (sessionId: string, patch: Record<string, unknown>) => void;
			};
			w.__bhqWorkspaces = workspaces;
			w.__bhqMutateSession = (sessionId: string, patch: Record<string, unknown>) => {
				for (const ws of workspaces) {
					const target = ws.sessions.find((s) => s.id === sessionId);
					if (target) Object.assign(target, patch);
				}
			};
			if (w.__aoFakeAgent) {
				w.__aoFakeAgent.snapshot = () => JSON.parse(JSON.stringify(workspaces));
			}
		},
		{ shellOn: shell, crewOn: crew, emptyQueue: empty, now: NOW },
	);

	await page.route("**/api/v1/projects/ao-demo", (route) =>
		route.fulfill({
			json: {
				status: "ok",
				project: {
					id: "ao-demo",
					name: "ao-demo",
					path: "/repos/ao-demo",
					kind: "single_repo",
					defaultBranch: "main",
					config: {},
				},
			},
		}),
	);

	let questionResolved = false;
	const resolvedPayloads: unknown[] = [];
	const autoFixPayloads: unknown[] = [];

	await page.route("**/api/v1/sessions/s-question/conversation/inputs/req-cookie/resolve", async (route) => {
		resolvedPayloads.push(route.request().postDataJSON());
		questionResolved = true;
		await page.evaluate(() => {
			(
				window as unknown as {
					__bhqMutateSession?: (id: string, patch: Record<string, unknown>) => void;
				}
			).__bhqMutateSession?.("s-question", {
				status: "working",
				displayStatus: "Working",
				activity: { state: "active", lastActivityAt: "2026-12-17T10:01:00.000Z" },
			});
		});
		return route.fulfill({ json: { status: "ok" } });
	});

	await page.route(/\/api\/v1\/sessions\/s-question\/conversation(?:\?|$)/, (route) => {
		if (route.request().method() !== "GET") return route.fulfill({ json: {} });
		return route.fulfill({
			json: {
				conversationId: "conv-s-question",
				sessionId: "s-question",
				harness: "claude-code",
				mode: "chat",
				controller: "ready",
				settings: {},
				oldestSequence: 1,
				latestSequence: 2,
				hasMoreBefore: false,
				turns: [{ id: "turn-1", state: "running", requestedAt: NOW, startedAt: NOW }],
				messages: [],
				activities: [
					{
						id: "act-q1",
						turnId: "turn-1",
						sequence: 2,
						revision: 1,
						createdAt: NOW,
						activityKind: "user_input",
						status: questionResolved ? "resolved" : "pending",
						summary: "Cookie name question",
						requestId: "req-cookie",
						detail: {
							message: "Keep the old cookie name, so people who are signed in stay signed in?",
							schema: {
								properties: {
									question_1: {
										type: "string",
										title: "Cookie name",
										description: "Keep the old cookie name, so people who are signed in stay signed in?",
										oneOf: [
											{
												const: "keep",
												title: "Keep the old name (Recommended)",
												description: "No one is signed out",
											},
											{
												const: "new",
												title: "Use a new name",
												description: "Everyone signs in again",
											},
											{
												const: "both",
												title: "Keep both for 30 days",
												description: "Then switch",
											},
										],
									},
									question_1_custom: {
										type: "string",
										title: "Other",
										_meta: {
											_askUserQuestionCustomAnswer: {
												isCustomAnswer: true,
												questionId: "question_1",
											},
										},
									},
								},
								required: ["question_1"],
							},
						},
					},
				],
			},
		});
	});

	await page.route(/\/api\/v1\/sessions\/s-review\/conversation(?:\?|$)/, (route) =>
		route.fulfill({
			json: {
				conversationId: "conv-s-review",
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
		}),
	);

	await page.route("**/api/v1/sessions/s-ci-off/auto-inject-ci", async (route) => {
		autoFixPayloads.push(route.request().postDataJSON());
		await page.evaluate(() => {
			(
				window as unknown as {
					__bhqMutateSession?: (id: string, patch: Record<string, unknown>) => void;
				}
			).__bhqMutateSession?.("s-ci-off", { autoInjectCI: true });
		});
		return route.fulfill({ json: { status: "ok", autoInjectCI: true } });
	});

	return { resolvedPayloads, autoFixPayloads };
}

test.describe("Needs you page", () => {
	test("answers questions in place, enables Fix checks, approves plans, supports keyboard navigation and unified menus, and keeps counts synced", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const { resolvedPayloads, autoFixPayloads } = await setupNeedsYouFixture(page, {
			shell: true,
			crew: true,
			empty: false,
		});

		const mod = process.platform === "darwin" ? "Meta" : "Control";
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Cmd/Ctrl+Shift+J opens Needs you with the first item open.
		await page.keyboard.press(`${mod}+Shift+J`);
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("shell-needs-you")).toBeVisible();

		// Wait for crew job + 3 qualifying sessions = 4 across Needs you page, sidebar, and strip.
		await expect(page.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "4");
		await expect(page.getByTestId("needs-you-readout")).toContainText("4 need you");
		await expect(page.getByTestId("shell-menu-needs")).toContainText("4");
		await expect(page.getByTestId("shell-strip-needs-you")).toContainText("4");

		// Excluded sessions never appear.
		const listText = (await page.getByTestId("needs-you-list").textContent()) ?? "";
		expect(listText).not.toContain("Auto-fixing CI failure");
		expect(listText).not.toContain("Address reviewer comments");
		expect(listText).not.toContain("Approved ready PR");

		// First item is open with amber BridgePanel.
		const openCard = page.getByTestId("needs-you-open-card");
		await expect(openCard).toHaveAttribute("data-needs-you-reason", "planWaiting");
		await expect(openCard.locator('[data-bhq-tone="amber"]')).toBeVisible();

		// Esc returns to Board, then sidebar Needs you returns to Needs you.
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);

		await page.getByTestId("shell-menu-needs").click();
		await expect(page).toHaveURL(/#\/needs-you$/);
		await expect(page.getByTestId("needs-you-open-card")).toBeVisible();

		// ArrowDown moves open card to the inline question; pick choice 2 and answer in place.
		await page.keyboard.press("ArrowDown");
		await expect(page.getByTestId("needs-you-open-card")).toHaveAttribute(
			"data-needs-you-item",
			"session:s-question",
		);
		await expect(page.getByTestId("needs-you-question-prompt")).toContainText(
			"Keep the old cookie name, so people who are signed in stay signed in?",
		);
		await expect(page.getByTestId("needs-you-question-branch")).toContainText("feat/auth-sessions");
		await expect(page.getByTestId("needs-you-option-1")).toHaveAttribute("data-selected", "true");

		await page.keyboard.press("2");
		await expect(page.getByTestId("needs-you-option-2")).toHaveAttribute("data-selected", "true");
		await page.getByTestId("needs-you-send-answer").click();

		await expect.poll(() => resolvedPayloads.length).toBe(1);
		expect(resolvedPayloads[0]).toEqual({ action: "accept", content: { question_1: "new" } });

		// Count drops from 4 to 3 everywhere.
		await expect(page.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "3");
		await expect(page.getByTestId("shell-menu-needs")).toContainText("3");
		await expect(page.getByTestId("shell-strip-needs-you")).toContainText("3");

		// Click Fix checks on the failing CI item -> PATCH turns auto-fix on and item leaves.
		await page.getByTestId("needs-you-fix-checks").click();
		await expect.poll(() => autoFixPayloads.length).toBe(1);
		expect(autoFixPayloads[0]).toEqual({ autoInjectCI: true });

		await expect(page.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "2");
		await expect(page.getByTestId("shell-menu-needs")).toContainText("2");
		await expect(page.getByTestId("shell-strip-needs-you")).toContainText("2");

		// Unified session menu opens from the row trigger; Esc closes the menu without leaving the page.
		await page.getByTestId("needs-you-menu-trigger-session:s-review").click();
		await expect(page.getByRole("menuitem", { name: /^Open$/ })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: /^Archive/ })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/needs-you$/);

		// Review plan lands on the crew session, and Esc returns to Needs you.
		await page.keyboard.press("ArrowUp");
		await expect(page.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-reason", "planWaiting");
		await page.getByTestId("needs-you-review-plan").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\?job=/);

		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/needs-you$/);

		// Approve plan resolves the crew plan in place, dropping count to 1.
		await page.getByTestId("needs-you-approve-plan").click();
		await expect(page.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "1");
		await expect(page.getByTestId("needs-you-readout")).toContainText("1 needs you");
		await expect(page.getByTestId("shell-menu-needs")).toContainText("1");
		await expect(page.getByTestId("shell-strip-needs-you")).toContainText("1");

		// Enter on the remaining review session opens it.
		await expect(page.getByTestId("needs-you-open-card")).toHaveAttribute("data-needs-you-item", "session:s-review");
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/s-review$/);
	});

	test("renders the All clear zero-state when nothing needs you", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await setupNeedsYouFixture(page, { shell: true, crew: true, empty: true });

		await page.goto("/#/needs-you");
		await fakeCrew(page, (engine) => engine.setScenario("empty"));
		await expect(page.getByTestId("shell-needs-you")).toHaveAttribute("data-needs-you-count", "0");
		await expect(page.getByTestId("needs-you-empty")).toContainText("All clear");
		await expect(page.getByTestId("needs-you-readout")).toContainText("All clear");
		await expect(page.getByTestId("shell-strip-needs-you")).toHaveCount(0);
	});

	test("redirects away from /needs-you when shell is off", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await setupNeedsYouFixture(page, { shell: false, crew: false, empty: true });

		await page.goto("/#/needs-you");
		await expect(page).toHaveURL(/#\/$/);
		await expect(page.getByTestId("shell-needs-you")).toHaveCount(0);
	});
});
