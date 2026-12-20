// Fork addition (Specs): E2E verification for the Specs tab (Files view, Edit/Save, Graph view, Recheck, Proposal review).
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { SpecsFake } from "../src/renderer/lib/specs/specs-fake";
import { installFakeAgent } from "./support/fake-bridge";

const CAPTURE_DIR_ENV = process.env.AO_SPECS_CAPTURE_DIR;

test.describe("Project Specs tab", () => {
	test("browses tree, opens F-12, edits and saves, inspects graph & recheck, and reviews a proposal", async ({
		page,
	}, testInfo) => {
		const CAPTURE_DIR = CAPTURE_DIR_ENV ?? testInfo.outputDir;
		mkdirSync(CAPTURE_DIR, { recursive: true });
		const specsFake = new SpecsFake();

		await installFakeAgent(page, {
			projectId: "ao-demo",
			projectName: "ao-demo",
			expandProject: true,
			workers: [],
		});

		await page.addInitScript(() => {
			localStorage.setItem("ao.shell", "1");
			localStorage.setItem("ao.crew", "1");
			localStorage.setItem("ao.plans", "1");
		});

		await page.route("**/api/v1/projects/ao-demo/specs**", async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const path = url.pathname;
			if (path.endsWith("/events")) {
				await route.abort();
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs" && req.method() === "GET") {
				await route.fulfill({ json: await specsFake.getTree("ao-demo") });
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs" && req.method() === "POST") {
				await route.fulfill({ json: await specsFake.createFeature("ao-demo", req.postDataJSON()) });
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs/file" && req.method() === "GET") {
				await route.fulfill({ json: await specsFake.getFile("ao-demo", url.searchParams.get("path") ?? "") });
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs/file" && req.method() === "PUT") {
				await route.fulfill({ json: await specsFake.updateFeature("ao-demo", req.postDataJSON()) });
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs/history") {
				const relPath = url.searchParams.get("path") ?? "";
				await route.fulfill({ json: { path: relPath, versions: await specsFake.getHistory("ao-demo", relPath) } });
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs/proposals" && req.method() === "GET") {
				const state = url.searchParams.get("state") ?? undefined;
				await route.fulfill({ json: { proposals: await specsFake.listProposals("ao-demo", state) } });
				return;
			}
			if (path.endsWith("/accept") && req.method() === "POST") {
				const parts = path.split("/");
				const proposalId = parts[parts.length - 2] ?? "";
				await route.fulfill({ json: { proposal: await specsFake.acceptProposal("ao-demo", proposalId) } });
				return;
			}
			if (path.endsWith("/recheck/dismiss") && req.method() === "POST") {
				const body = req.postDataJSON() as { featureId: string; requirementId?: string };
				await specsFake.dismissRecheck("ao-demo", body.featureId, body.requirementId);
				await route.fulfill({ json: { ok: true } });
				return;
			}
			if (path === "/api/v1/projects/ao-demo/specs/export") {
				await route.fulfill({ json: await specsFake.exportMarkdown("ao-demo") });
				return;
			}
			await route.fulfill({ status: 404, json: { error: "not_found" } });
		});

		await page.route("**/api/v1/projects/ao-demo/crew/records**", async (route) => {
			await route.fulfill({ json: { records: [] } });
		});

		// 1. Open Specs tab and select F-12 in Files view.
		await page.goto("/#/projects/ao-demo/specs");
		await expect(page.getByTestId("specs-page")).toBeVisible();
		await page.getByTestId("specs-tree-item-F-12").click();
		await expect(page.getByTestId("specs-req-R-1")).toBeVisible();
		await expect(page.getByTestId("specs-req-R-2")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/specs-files.png` });

		// 2. Open proposal review, verify diff, and accept & commit.
		await page.getByTestId("specs-open-proposal").click();
		await expect(page.getByTestId("spec-change-review")).toBeVisible();
		await expect(page.getByTestId("spec-diff-viewer")).toBeVisible();
		await expect(page.getByTestId("spec-diff-viewer")).toContainText("under 3 seconds on CI");
		await page.screenshot({ path: `${CAPTURE_DIR}/specs-change-review.png` });

		await page.getByTestId("spec-proposal-accept").click();
		await expect(page.getByTestId("spec-change-review")).toBeHidden();

		// 3. Edit and save F-12.
		await page.getByTestId("specs-edit-btn").click();
		await expect(page.getByTestId("specs-editor-wrap")).toBeVisible();
		await page.getByTestId("specs-save-commit").click();
		await expect(page.getByTestId("specs-editor-wrap")).toBeHidden();

		// 4. Switch to Graph view, pick F-9 (recheck), capture, and dismiss recheck.
		await page.getByTestId("specs-view-graph").click();
		await expect(page.getByTestId("specs-graph-view")).toBeVisible();
		await page.getByTestId("spec-graph-node-F-9").click();
		await expect(page.getByTestId("spec-recheck-card")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/specs-graph.png` });

		await page.getByTestId("spec-dismiss-recheck").click();
		await expect(page.getByTestId("spec-recheck-card")).toBeHidden();
	});
});
