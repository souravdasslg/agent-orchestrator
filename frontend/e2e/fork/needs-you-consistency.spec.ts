import { expect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");

test("Needs you counts match across sidebar, project rows, Home, tray, OS dock badge, and attention shortcuts", async ({ page }) => {
	await installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", workers: [] });

	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");

		const now = "2026-12-09T10:00:00.000Z";
		const makeSession = (projectId: string, projectName: string, overrides: Record<string, unknown>) => ({
			workspaceId: projectId,
			workspaceName: projectName,
			provider: "codex",
			kind: "worker",
			mode: "chat",
			branch: `feat/${String(overrides.id)}`,
			status: "idle",
			createdAt: now,
			updatedAt: now,
			prs: [],
			...overrides,
		});

		const workspaces = [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "single_repo",
				path: "/repos/ao-demo",
				type: "main",
				orchestratorAgent: "codex",
				sessions: [
					makeSession("ao-demo", "ao-demo", {
						id: "s-question",
						title: "Confirm retry limit",
						status: "needs_input",
						displayStatus: "Needs input",
						activity: { state: "waiting_input", lastActivityAt: now },
						updatedAt: "2026-12-09T10:08:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-ci-off",
						title: "Fix unit test timeout",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "needs_review",
						autoInjectCI: false,
						updatedAt: "2026-12-09T10:07:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-ci-on",
						title: "Auto-fixing CI failure",
						status: "ci_failed",
						displayStatus: "CI failing",
						kanbanColumn: "needs_review",
						autoInjectCI: true,
						updatedAt: "2026-12-09T10:07:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-conflict-idle",
						title: "Rebase checkout migration",
						status: "pr_open",
						displayStatus: "Merge conflicts",
						kanbanColumn: "needs_review",
						activity: { state: "idle", lastActivityAt: now },
						updatedAt: "2026-12-09T10:06:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-conflict-working",
						title: "Agent resolving conflict",
						status: "working",
						displayStatus: "Merge conflicts",
						kanbanColumn: "needs_review",
						activity: { state: "active", lastActivityAt: now },
						updatedAt: "2026-12-09T10:06:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-changes-requested",
						title: "Address reviewer comments",
						status: "changes_requested",
						displayStatus: "Changes requested",
						kanbanColumn: "needs_review",
						updatedAt: "2026-12-09T10:05:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-approved",
						title: "Approved ready PR",
						status: "approved",
						displayStatus: "Approved",
						kanbanColumn: "ready",
						updatedAt: "2026-12-09T10:05:00.000Z",
					}),
					makeSession("ao-demo", "ao-demo", {
						id: "s-review",
						title: "Review pagination PR",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
						updatedAt: "2026-12-09T10:04:00.000Z",
					}),
				],
			},
			{
				id: "docs-site",
				name: "docs-site",
				kind: "single_repo",
				path: "/repos/docs-site",
				type: "main",
				orchestratorAgent: "codex",
				sessions: [
					makeSession("docs-site", "docs-site", {
						id: "s-docs-review",
						title: "Review API reference PR",
						status: "review_pending",
						displayStatus: "Awaiting review",
						kanbanColumn: "needs_review",
						updatedAt: "2026-12-09T10:09:00.000Z",
					}),
					makeSession("docs-site", "docs-site", {
						id: "s-docs-mergeable",
						title: "Mergeable guide update",
						status: "mergeable",
						displayStatus: "Mergeable",
						kanbanColumn: "ready",
						updatedAt: "2026-12-09T10:03:00.000Z",
					}),
				],
			},
		];

		const fake = (window as unknown as { __aoFakeAgent?: { snapshot: () => unknown[] } }).__aoFakeAgent;
		if (fake) {
			fake.snapshot = () => JSON.parse(JSON.stringify(workspaces));
		}

		const w = window as unknown as {
			ao?: {
				tray: { setAttentionState: (state: unknown) => void };
				notifications: { setBadge: (count: number) => Promise<void> };
				app: { onShortcut: (cb: (event: { id: string }) => void) => () => void };
			};
			__bhqTraySnapshots?: unknown[];
			__bhqBadgeCounts?: number[];
			__bhqFireShortcut?: (id: string) => void;
		};
		const traySnapshots: unknown[] = [];
		const badgeCounts: number[] = [];
		const shortcutListeners = new Set<(event: { id: string }) => void>();
		w.__bhqTraySnapshots = traySnapshots;
		w.__bhqBadgeCounts = badgeCounts;
		w.__bhqFireShortcut = (id: string) => {
			for (const listener of shortcutListeners) listener({ id });
		};
		if (w.ao) {
			const origTray = w.ao.tray.setAttentionState;
			w.ao.tray.setAttentionState = (state: unknown) => {
				traySnapshots.push(state);
				return origTray(state);
			};
			const origBadge = w.ao.notifications.setBadge;
			w.ao.notifications.setBadge = async (count: number) => {
				badgeCounts.push(count);
				return origBadge(count);
			};
			w.ao.app.onShortcut = (cb: (event: { id: string }) => void) => {
				shortcutListeners.add(cb);
				return () => {
					shortcutListeners.delete(cb);
				};
			};
		}
	});

	// Deliberately provide a different unread notification count (2) to prove the
	// OS dock badge follows the Needs you selector (7), not unread notifications.
	await page.route("**/api/v1/notifications*", (route) =>
		route.fulfill({
			json: {
				notifications: [
					{
						id: "ntf-1",
						sessionId: "s-approved",
						projectId: "ao-demo",
						prUrl: "",
						type: "ready_to_merge",
						title: "Approved ready PR",
						body: "Ready to merge",
						status: "unread",
						createdAt: "2026-12-09T10:05:00.000Z",
						target: { kind: "session", sessionId: "s-approved" },
					},
					{
						id: "ntf-2",
						sessionId: "s-docs-mergeable",
						projectId: "docs-site",
						prUrl: "",
						type: "ready_to_merge",
						title: "Mergeable guide update",
						body: "Ready to merge",
						status: "unread",
						createdAt: "2026-12-09T10:03:00.000Z",
						target: { kind: "session", sessionId: "s-docs-mergeable" },
					},
				],
				unreadCount: 2,
				unresolvedCount: 2,
			},
		}),
	);

	await page.goto("/#/");
	await expect(page.getByTestId("shell-home")).toBeVisible({ timeout: 15_000 });

	// Preview crew engine seeds one awaiting-approval crew plan per project (2 total),
	// plus 5 qualifying sessions (4 in ao-demo + 1 in docs-site) = 7 Needs you items.
	await expect(page.getByTestId("shell-menu-needs")).toContainText("7");
	await expect(page.getByTestId("shell-project-counts-ao-demo")).toContainText("5");
	await expect(page.getByTestId("shell-project-counts-docs-site")).toContainText("2");

	const homeNeeds = page.getByTestId("shell-home-needs-you");
	await expect(homeNeeds.locator("h2")).toContainText("7");
	for (const included of [
		"Confirm retry limit",
		"Fix unit test timeout",
		"Rebase checkout migration",
		"Review API reference PR",
		"Review pagination PR",
	]) {
		await expect(homeNeeds).toContainText(included);
	}
	for (const excluded of [
		"Auto-fixing CI failure",
		"Agent resolving conflict",
		"Address reviewer comments",
		"Approved ready PR",
		"Mergeable guide update",
	]) {
		await expect(homeNeeds).not.toContainText(excluded);
	}

	const crewPlanIds = await page.evaluate(async () => {
		const fake = (
			window as unknown as {
				__aoCrewFake?: { listJobs(projectId: string): Promise<Array<{ id: string; phase: string }>> };
			}
		).__aoCrewFake;
		if (!fake) return [];
		const [demoJobs, docsJobs] = await Promise.all([fake.listJobs("ao-demo"), fake.listJobs("docs-site")]);
		return [...demoJobs, ...docsJobs].filter((j) => j.phase === "awaiting_approval").map((j) => j.id);
	});
	expect(crewPlanIds).toHaveLength(2);

	// Tray payload and OS dock badge both reflect the exact same 7 Needs you items.
	await expect
		.poll(async () =>
			page.evaluate(() => {
				const w = window as unknown as {
					__bhqTraySnapshots?: Array<{ sessions: Array<{ sessionId: string; zone: string }> }>;
				};
				return w.__bhqTraySnapshots?.at(-1)?.sessions ?? [];
			}),
		)
		.toEqual([
			expect.objectContaining({ sessionId: expect.stringMatching(/^crew-job:/), zone: "action" }),
			expect.objectContaining({ sessionId: expect.stringMatching(/^crew-job:/), zone: "action" }),
			expect.objectContaining({ sessionId: "s-question", zone: "action" }),
			expect.objectContaining({ sessionId: "s-ci-off", zone: "action" }),
			expect.objectContaining({ sessionId: "s-conflict-idle", zone: "action" }),
			expect.objectContaining({ sessionId: "s-docs-review", zone: "action" }),
			expect.objectContaining({ sessionId: "s-review", zone: "action" }),
		]);

	await expect
		.poll(async () =>
			page.evaluate(() => (window as unknown as { __bhqBadgeCounts?: number[] }).__bhqBadgeCounts?.at(-1)),
		)
		.toBe(7);

	// Attention shortcut steps through crew plans first, then the waiting session.
	await page.evaluate(() => (window as unknown as { __bhqFireShortcut?: (id: string) => void }).__bhqFireShortcut?.("next-attention-session"));
	await expect(page).toHaveURL(/#\/projects\/(ao-demo|docs-site)\/crew\?job=/);

	await page.evaluate(() => (window as unknown as { __bhqFireShortcut?: (id: string) => void }).__bhqFireShortcut?.("next-attention-session"));
	await expect(page).toHaveURL(/#\/projects\/(ao-demo|docs-site)\/crew\?job=/);

	await page.evaluate(() => (window as unknown as { __bhqFireShortcut?: (id: string) => void }).__bhqFireShortcut?.("next-attention-session"));
	await expect(page).toHaveURL(/#\/projects\/ao-demo\/sessions\/s-question/);
});
