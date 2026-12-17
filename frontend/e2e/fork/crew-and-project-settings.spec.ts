// Fork addition (Shell): end-to-end tests for the Crew tab (Members, Rules,
// Files, Memory, and shadcn DialogContent modals), the Project Settings tab
// (General, Agents, Scripts, Environment, vocabulary labels, save, and Esc),
// and shell-off parity confirming the upstream Project Settings modal stays intact.

import { expect, test, type Page } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";

test.use({ viewport: { width: 1440, height: 900 } });

interface MockProjectState {
	id: string;
	name: string;
	path: string;
	kind: string;
	repo: string;
	defaultBranch: string;
	config: {
		defaultBranch?: string;
		sessionPrefix?: string;
		autoReview?: boolean;
		workersRequestReview?: boolean;
		worker?: { agent: string };
		orchestrator?: { agent: string };
		agentRules?: string;
		orchestratorRules?: string;
		postCreate?: string[];
		preRemove?: string[];
		env?: Record<string, string>;
	};
}

async function installCrewAndSettingsRoutes(page: Page, options: { shellOn: boolean }) {
	const project: MockProjectState = {
		id: "ao-demo",
		name: "ao-demo",
		path: "/repos/ao-demo",
		kind: "single_repo",
		repo: "https://github.com/example/ao-demo",
		defaultBranch: "main",
		config: {
			defaultBranch: "main",
			sessionPrefix: "hq",
			autoReview: true,
			workersRequestReview: false,
			worker: { agent: "claude-code" },
			orchestrator: { agent: "claude-code" },
			agentRules: "Keep each change to one pull request.",
			orchestratorRules: "Keep tasks scoped to one PR per issue.",
			postCreate: ["pnpm install --frozen-lockfile"],
			preRemove: ["docker compose down --volumes"],
			env: { PORT: "3000" },
		},
	};

	const putPayloads: unknown[] = [];
	const patchPayloads: unknown[] = [];

	await page.addInitScript((shellOn) => {
		localStorage.setItem("ao.shell", shellOn ? "1" : "0");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
		localStorage.setItem("ao.sidebar.expanded-projects", JSON.stringify({ "ao-demo": true }));
	}, options.shellOn);

	await installFakeAgent(page, {
		projectId: "ao-demo",
		projectName: "ao-demo",
		expandProject: true,
		workers: [
			{
				id: "ao-demo-work",
				title: "Fix login redirect",
				status: "working",
				activity: "active",
				branch: "fix/login-redirect",
			},
		],
	});

	// Expose a second local project so Copy from another project has a candidate.
	await page.addInitScript(() => {
		const agent = window.__aoFakeAgent as unknown as {
			snapshot: () => Array<Record<string, unknown>>;
		};
		const orig = agent.snapshot.bind(agent);
		agent.snapshot = () => [
			...orig(),
			{
				id: "docs-site",
				name: "docs-site",
				kind: "local",
				path: "/repos/docs-site",
				sessions: [],
			},
		];
	});

	await page.route("**/api/v1/projects/ao-demo/instructions", async (route) => {
		if (route.request().method() === "PATCH") {
			const body = route.request().postDataJSON() as { agentRules?: string; orchestratorRules?: string };
			patchPayloads.push(body);
			if (body.agentRules !== undefined) project.config.agentRules = body.agentRules || undefined;
			if (body.orchestratorRules !== undefined) {
				project.config.orchestratorRules = body.orchestratorRules || undefined;
			}
			return route.fulfill({ json: { status: "ok", project } });
		}
		return route.fulfill({ json: { status: "ok", project } });
	});

	await page.route("**/api/v1/projects/ao-demo", async (route) => {
		if (route.request().method() === "PUT") {
			const body = route.request().postDataJSON() as {
				displayName?: string;
				config?: MockProjectState["config"];
			};
			putPayloads.push(body);
			if (body.displayName) project.name = body.displayName;
			if (body.config) project.config = { ...project.config, ...body.config };
			return route.fulfill({ json: { status: "ok", project } });
		}
		return route.fulfill({ json: { status: "ok", project } });
	});

	await page.route("**/api/v1/agents/readiness*", (route) =>
		route.fulfill({
			json: {
				status: "ok",
				agents: [
					{
						id: "claude-code",
						name: "Claude Code",
						installation: { state: "installed" },
						authentication: { state: "authorized" },
					},
					{
						id: "codex",
						name: "Codex",
						installation: { state: "installed" },
						authentication: { state: "authorized" },
					},
				],
			},
		}),
	);

	await page.route("**/api/v1/settings", (route) =>
		route.fulfill({
			json: {
				defaultSessionMode: "chat",
				harnessDefaults: {},
				chatHarnesses: ["claude-code", "codex"],
				client: "",
				localEnabled: true,
				cloudEnabled: false,
				cloudControlPlaneUrl: "",
				trackerIntakeEnabled: true,
			},
		}),
	);

	return { project, putPayloads, patchPayloads };
}

test.describe("Crew and Project Settings tabs (shell on)", () => {
	test("project menu Crew lands on Crew tab and supports Members, Rules, Files, Memory, and modals", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		await installCrewAndSettingsRoutes(page, { shellOn: true });

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Open project menu and choose Crew -> lands on Crew tab (not a crew session).
		await page.getByTestId("project-header-menu-trigger").click();
		await page.getByRole("menuitem", { name: "Crew" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);
		await expect(page.getByTestId("crew-manage-page")).toBeVisible();
		await expect(page.getByTestId("crew-room")).toHaveCount(0);

		// Members sub-tab renders Bridge table with vocabulary labels.
		await expect(page.locator("[data-crew-member]")).toHaveCount(6);
		await expect(page.getByText("Called in by")).toBeVisible();
		await expect(page.locator('[data-crew-member="captain"]')).toContainText("Every session");
		await expect(page.getByRole("button", { name: "Import agents" })).toBeVisible();

		// Add member dialog uses shadcn DialogContent with secondary Cancel and no close X beside Cancel.
		await page.getByRole("button", { name: "Add member" }).click();
		const memberDialog = page.getByTestId("crew-member-drawer");
		await expect(memberDialog).toBeVisible();
		await expect(memberDialog).toHaveAttribute("data-slot", "dialog-content");
		await expect(memberDialog.locator("[data-dialog-x]")).toHaveCount(0);
		await memberDialog.getByLabel("Name").fill("Security");
		await memberDialog.getByLabel("What I do").fill("Audits auth changes");
		await memberDialog.getByLabel("Called in by").fill("auth, token");
		await memberDialog.getByRole("button", { name: "Save" }).click();
		await expect(memberDialog).toBeHidden();
		await expect(page.locator('[data-crew-member="security"]')).toBeVisible();

		// Remove added member via overflow menu -> ConfirmDialog (rule 5: never hover-only).
		await page.getByRole("button", { name: "Actions for Security" }).click();
		await page.getByRole("menuitem", { name: "Remove" }).click();
		const confirmDialog = page.getByRole("dialog", { name: "Remove Security?" });
		await expect(confirmDialog).toBeVisible();
		await confirmDialog.getByRole("button", { name: "Remove" }).click();
		await expect(page.locator('[data-crew-member="security"]')).toHaveCount(0);

		// Import agents modal uses DialogContent and imports an agent file.
		await page.getByRole("button", { name: "Import agents" }).click();
		const importModal = page.getByTestId("crew-import-modal");
		await expect(importModal).toBeVisible();
		await expect(importModal).toHaveAttribute("data-slot", "dialog-content");
		await importModal.getByRole("checkbox").first().click();
		await importModal.getByRole("button", { name: "Import 1" }).click();
		await expect(importModal).toBeHidden();
		await expect(page.locator("[data-crew-member]")).toHaveCount(7);

		// Rules sub-tab persists saved rules and links to Settings > Agents.
		await page.getByTestId("crew-manage-tab-rules").click();
		const rulesBox = page.getByRole("textbox", { name: "Rules" });
		await rulesBox.fill("Answer in British English. Keep commits small.");
		await page.getByRole("button", { name: "Save rules" }).click();
		await expect(page.getByText("Saved.")).toBeVisible();

		// Files sub-tab shows "Files", count limit, and adds + moves an item via menu.
		await page.getByTestId("crew-manage-tab-context").click();
		await expect(page.getByTestId("crew-manage-tab-context")).toContainText("Files");
		await expect(page.getByTestId("crew-files-count")).toContainText("4 of 24");
		await page.getByRole("button", { name: "Add link" }).click();
		await page.getByLabel("Title").fill("Token spec");
		await page.getByLabel("URL").fill("https://figma.com/design/TEST/tokens");
		await page.getByRole("button", { name: "Save" }).click();
		await expect(page.getByText("Token spec")).toBeVisible();
		await expect(page.getByTestId("crew-files-count")).toContainText("5 of 24");

		// Memory sub-tab renders 4-item note menu and read-only PM records.
		await page.getByTestId("crew-manage-tab-memory").click();
		await page.getByRole("button", { name: "Actions for M-4" }).click();
		await expect(page.getByRole("menuitem", { name: "Unpin" })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Archive" })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
		await page.keyboard.press("Escape");

		const recordsPanel = page.getByTestId("crew-pm-records");
		await expect(recordsPanel).toContainText("Decided by you");
		await expect(recordsPanel).toContainText("Decided by the crew");
		await expect(recordsPanel.getByRole("button")).toHaveCount(0);

		// Copy modal uses DialogContent and copies rules without touching memory.
		await page.getByTestId("crew-copy-trigger").click();
		const copyModal = page.getByTestId("crew-copy-modal");
		await expect(copyModal).toBeVisible();
		await expect(copyModal).toHaveAttribute("data-slot", "dialog-content");
		await copyModal.getByLabel("Members").uncheck();
		await copyModal.getByRole("button", { name: "Copy crew" }).click();
		await expect(copyModal).toBeHidden();

		// Rules tab link routes to Project Settings > Agents.
		await page.getByTestId("crew-manage-tab-rules").click();
		await page.getByTestId("crew-rules-open-settings-agents").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("project-settings-section-agents")).toHaveAttribute("aria-selected", "true");
	});

	test("project menu Project settings lands on Settings tab, switches sections, saves changes, and Esc goes back", async ({
		page,
	}) => {
		test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
		const { project, putPayloads } = await installCrewAndSettingsRoutes(page, { shellOn: true });

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible({ timeout: 15_000 });

		// Open project menu -> Project settings lands on the page tab (no modal dialog).
		await page.getByTestId("project-header-menu-trigger").click();
		await page.getByRole("menuitem", { name: "Project settings" }).click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-settings")).toBeVisible();
		await expect(page.getByRole("dialog")).toHaveCount(0);

		// General section renders Builder HQ vocabulary labels and saves a change.
		await expect(page.getByText("Start from branch")).toBeVisible();
		await expect(page.getByText("Branch prefix")).toBeVisible();
		await expect(page.getByText("Review every pull request")).toBeVisible();
		await expect(page.getByText("Sessions request a built-in review")).toBeVisible();
		await expect(page.getByText("Turn issues into sessions")).toBeVisible();

		await page.getByRole("button", { name: /Edit Branch prefix/i }).click();
		const prefixInput = page.locator("#sessionPrefix");
		await prefixInput.fill("bhq");
		await prefixInput.blur();
		await expect.poll(() => putPayloads.length, { timeout: 10_000 }).toBeGreaterThan(0);
		expect(project.config.sessionPrefix).toBe("bhq");

		// Agents section renders Session agent, Lead, Worker rules, Lead rules, and Crew rules link.
		await page.getByTestId("project-settings-section-agents").click();
		await expect(page.getByTestId("project-settings-rules-block")).toBeVisible();
		await expect(page.getByText("Worker rules", { exact: true })).toBeVisible();
		await expect(page.getByText("Lead rules", { exact: true })).toBeVisible();

		// Scripts section renders Setup and Cleanup.
		await page.getByTestId("project-settings-section-scripts").click();
		await expect(page.getByRole("tab", { name: "Setup" })).toBeVisible();
		await expect(page.getByRole("tab", { name: "Cleanup" })).toBeVisible();

		// Environment section renders variables.
		await page.getByTestId("project-settings-section-environment").click();
		await expect(page.getByRole("button", { name: "Add variable" })).toBeVisible();

		// Crew rules link from Agents lands on Crew > Rules.
		await page.getByTestId("project-settings-section-agents").click();
		await page.getByTestId("project-settings-crew-rules-link").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/crew\/manage$/);
		await expect(page.getByTestId("crew-manage-tab-rules")).toHaveAttribute("aria-selected", "true");

		// Navigating back to Settings and pressing Esc returns to the previous page.
		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("shell-project-header")).toBeVisible();
		await page.getByTestId("project-tab-settings").click();
		await expect(page).toHaveURL(/#\/projects\/ao-demo\/settings$/);
		await expect(page.getByTestId("shell-project-settings")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/#\/projects\/ao-demo$/);
	});
});

test.describe("Project Settings shell-off parity", () => {
	test("keeps opening the upstream Project Settings modal when shell is disabled", async ({ page }) => {
		test.skip(process.env.VITE_AO_SHELL === "1", "requires shell disabled");
		await installCrewAndSettingsRoutes(page, { shellOn: false });

		await page.goto("/#/projects/ao-demo");
		await expect(page.getByTestId("board-topbar-label")).toBeVisible({ timeout: 15_000 });

		await page.locator('[data-telemetry-id="sidebar.project_menu"]').first().click();
		await page.getByRole("menuitem", { name: "Project settings" }).click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await expect(page.getByTestId("shell-project-settings")).toHaveCount(0);
		await expect(dialog.getByText("Default branch")).toBeVisible();
	});
});
