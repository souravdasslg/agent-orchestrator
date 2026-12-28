// Fork addition (Specs): E2E verification for the Specs tab (reading, editing, map, recheck, proposal review, agents writing specs).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { installFakeAgent } from "./support/fake-bridge";

const openFeature = (page: Page, id: string) => page.getByTestId(`specs-item-${id}`).click();

async function editFeature(page: Page) {
	await page.getByTestId("specs-feature-menu").click();
	await page.getByTestId("specs-edit-btn").click();
	await expect(page.getByTestId("specs-editor-wrap")).toBeVisible();
}

async function openSpecs(page: Page, project = "ao-demo") {
	await installFakeAgent(page, { projectId: project, projectName: project, expandProject: true, workers: [] });
	await page.addInitScript(() => {
		for (const flag of ["ao.shell", "ao.crew", "ao.plans"]) localStorage.setItem(flag, "1");
	});
	await page.route(`**/api/v1/projects/${project}/crew/records**`, (route) => route.fulfill({ json: { records: [] } }));
	await page.goto(`/#/projects/${project}/specs`);
	await expect(page.getByTestId("specs-page")).toBeVisible();
}

const CAPTURE_DIR_ENV = process.env.AO_SPECS_CAPTURE_DIR;

test.describe("Project Specs tab", () => {
	test("opens F-12, edits and saves, inspects graph & recheck, and reviews a proposal", async ({
		page,
	}, testInfo) => {
		const CAPTURE_DIR = CAPTURE_DIR_ENV ?? testInfo.outputDir;
		mkdirSync(CAPTURE_DIR, { recursive: true });
		// The renderer-only dev server answers from the built-in sample specs, so nothing is mocked here.
		await openSpecs(page);

		// 1. Select F-12 in Files view.
		await openFeature(page, "F-12");
		await expect(page.getByTestId("specs-req-R-1")).toBeVisible();
		await expect(page.getByTestId("specs-req-R-2")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/specs-files.png` });

		// 2. Open proposal review, verify diff, and accept.
		await page.getByTestId("specs-open-proposal").click();
		await expect(page.getByTestId("spec-change-review")).toBeVisible();
		await expect(page.getByTestId("spec-diff-viewer")).toBeVisible();
		await expect(page.getByTestId("spec-diff-viewer")).toContainText("under 3 seconds on CI");
		await page.screenshot({ path: `${CAPTURE_DIR}/specs-change-review.png` });

		await page.getByTestId("spec-proposal-accept").click();
		await expect(page.getByTestId("spec-change-review")).toBeHidden();

		// 3. Edit and save F-12.
		await editFeature(page);
		await page.getByTestId("specs-save").click();
		await expect(page.getByTestId("specs-editor-wrap")).toBeHidden();

		// 4. Switch to the map, pick F-9 (recheck), capture, and dismiss recheck.
		await page.getByTestId("specs-view-graph").click();
		await expect(page.getByTestId("specs-graph-view")).toBeVisible();
		await page.getByTestId("spec-graph-node-F-9").click();
		await expect(page.getByTestId("spec-recheck-card")).toBeVisible();
		await page.screenshot({ path: `${CAPTURE_DIR}/specs-graph.png` });

		await page.getByTestId("spec-dismiss-recheck").click();
		await expect(page.getByTestId("spec-recheck-card")).toBeHidden();
	});

	test("stays in shape with endless names, a long flow and narrow windows", async ({ page }) => {
		await openSpecs(page);
		await openFeature(page, "F-12");

		const word = "Donaudampfschifffahrtsgesellschaftskapitaenskajuete".repeat(3);
		const steps = Array.from({ length: 20 }, (_, i) => `n${i}["${i % 3 ? `Step ${i}` : word} (R-1)"] --> n${i + 1}`).join("\n");
		await editFeature(page);
		const spec = `---\nid: F-12\ntitle: ${word}\nstatus: building\nowner: pm\n---\n## Why\n${word}\n\n## Requirements\n- R-1 ${word} \`src/${word}/${word}.ts\`\n- R-2 Text. Known gap: ${word} <img src=x onerror=alert(1)>\n\n## Outline\n- ${word}: ${word}\n  - R-1 ${word}\n- Second: ${word}\n  - R-2 ${word}\n\n## Flow\nflowchart LR\n${steps}\nn2 -.-> p1["${word}"]\nn2 -.-> p2["Second"]\nn2 -.-> p3["Third"]\nn9 --> n3\n`;
		await page.getByTestId("specs-editor-wrap").locator(".cm-content").fill(spec, { timeout: 5_000 });
		await page.getByTestId("specs-save").click();
		await expect(page.getByTestId("spec-step-n20")).toBeAttached();
		await page.getByTestId("specs-req-R-2").getByRole("button").first().click();

		for (const width of [1720, 1280, 1000, 760]) {
			await page.setViewportSize({ width, height: 800 });
			const broken = () =>
				page.getByTestId("specs-page").evaluate((root) => {
					const found: string[] = [];
					if (root.scrollWidth > root.clientWidth + 1) found.push("the page scrolls sideways");
					for (const el of root.querySelectorAll<HTMLElement>("button, h2, h3, p, dd, summary")) {
						const style = getComputedStyle(el);
						if (el.clientWidth === 0 || style.display === "inline" || style.textOverflow === "ellipsis") continue;
						if (el.scrollWidth > el.clientWidth + 1) found.push(`text spills out of ${el.className}`);
					}
					const boxes = [...root.querySelectorAll('[data-testid^="spec-step-"]')].map((el) => el.getBoundingClientRect());
					boxes.forEach((a, i) => {
						for (const b of boxes.slice(i + 1)) {
							if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) found.push("steps overlap");
						}
					});
					const side = root.querySelector('[data-testid="specs-tree"]')!.getBoundingClientRect();
					const doc = root.querySelector('[data-testid="specs-doc-pane"]')!.getBoundingClientRect();
					if (side.right > doc.left + 1 && side.bottom > doc.top + 1) found.push("the list covers the page");
					return found;
				});
			await expect.poll(broken, { message: `at ${width}px` }).toEqual([]);
		}
		expect(await page.getByTestId("specs-page").locator('img[src="x"]').count()).toBe(0);
	});

	test("lets agents write specs from the code, stopped halfway and finished later", async ({ page }) => {
		test.setTimeout(120_000);
		await page.addInitScript(() => {
			(globalThis as { aoSpecRunDemo?: { speed: number } }).aoSpecRunDemo = { speed: 2 };
		});
		await openSpecs(page, "docs-site");
		await page.getByTestId("specs-write-from-code").click();
		await expect(page.locator(".spr-scene canvas")).toBeVisible();
		await expect(page.locator('.spr-list li[data-state="written"]').first()).toBeVisible({ timeout: 20_000 });

		await page.getByRole("button", { name: "Stop", exact: true }).click();
		await page.getByRole("button", { name: "Write the rest" }).click();
		await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Keep all 12" }).click({ timeout: 60_000 });
		await expect(page.getByTestId("specs-overview")).toBeVisible();
		expect(await page.locator('[data-testid^="specs-item-"]').count()).toBe(12);
	});
});
