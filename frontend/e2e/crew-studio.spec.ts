// Fork addition (Crew): Studio on the preview's fake crew engine, in a real
// browser: the 3D room answers the pointer and the keyboard, follows the
// crew, gives back its graphics memory, and works in its own window.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { crewOf } from "../src/renderer/test/studio-fixtures";
import { MEMBERS_KEY } from "../src/renderer/lib/crew/crew-fixtures";
import { fakeCrew as fake, setupCrewStudio } from "./support/crew-studio";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";
const shellOn = process.env.VITE_AO_SHELL === "1";

test.use({ channel: "chrome", viewport: { width: 1440, height: 900 } });

const tagOf = (page: Page, memberId: string) => page.locator(`[data-studio-tag="${memberId}"]`);

async function centre(target: Locator) {
	const box = await target.boundingBox();
	if (!box) throw new Error("not on screen");
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
}

/** Waits until nobody walks and the view stands still. */
async function settled(page: Page, memberId = "captain") {
	let last = "";
	await expect.poll(async () => {
		const now = JSON.stringify(await tagOf(page, memberId).boundingBox());
		const same = now === last;
		last = now;
		return same;
	}, { intervals: [400], timeout: 25_000 }).toBe(true);
}

test("Studio opens from the board, answers a waiting plan and exits back @T0", async ({ page }) => {
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}`);
	await page.getByTestId(shellOn ? "project-tab-studio" : "studio-button").click();
	await expect(page).toHaveURL(/#\/projects\/notes-app\/studio/);
	// An overlay on the board, or a tab of the shell's project page.
	const studio = page.getByRole(shellOn ? "main" : "dialog", { name: "Studio" });
	await expect(studio.getByTestId("studio-room-view").locator("canvas")).toHaveCount(1);
	await expect(studio.getByTestId("studio-status")).toContainText("The plan is ready.");
	for (const memberId of ["captain", "designer", "builder", "qa", "reviewer", "pm"]) await expect(tagOf(page, memberId)).toBeVisible();

	await studio.getByRole("button", { name: "Review plan" }).click();
	await studio.getByRole("button", { name: "Approve plan" }).click();
	await expect(studio.getByTestId("studio-status")).toContainText("working.");
	await expect(studio.getByRole("textbox", { name: "Message the crew team" })).toBeVisible();

	await page.locator("body").press("Escape");
	await expect(studio).toBeHidden();
	await expect(page).toHaveURL(/#\/projects\/notes-app$/);
});

test("the room turns, zooms and moves, and shows whole again @T0", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await fake(page, (engine) => engine.setScenario("running"));
	await expect(page.getByTestId("studio-status")).toContainText("working.");
	await settled(page);
	const room = await centre(page.getByTestId("studio-room-view"));
	const gap = async () => {
		const [captain, qa] = [await centre(tagOf(page, "captain")), await centre(tagOf(page, "qa"))];
		return { x: qa.x - captain.x, y: qa.y - captain.y };
	};
	const home = await gap();

	const drag = async (button: "left" | "right", dx: number, dy: number) => {
		await page.mouse.move(room.x, room.y + room.height * 0.3);
		await page.mouse.down({ button });
		await page.mouse.move(room.x + dx, room.y + room.height * 0.3 + dy, { steps: 8 });
		await page.mouse.up({ button });
		await settled(page);
	};
	// Turned half round, who stood on the left stands on the right.
	await drag("left", 560, 0);
	expect(Math.sign((await gap()).x)).toBe(-Math.sign(home.x));
	await page.keyboard.press("0");
	await settled(page);
	expect((await gap()).x).toBeCloseTo(home.x, -1);

	await page.mouse.move(room.x, room.y);
	for (let i = 0; i < 4; i += 1) {
		await page.mouse.wheel(0, -300);
		await page.waitForTimeout(100);
	}
	await settled(page);
	expect((await gap()).x).toBeGreaterThan(home.x * 1.3);
	await page.getByRole("button", { name: "Show the whole room" }).click();
	await settled(page);

	const before = await centre(tagOf(page, "captain"));
	await drag("right", 120, 0);
	expect((await centre(tagOf(page, "captain"))).x).toBeGreaterThan(before.x + 40);
	await page.keyboard.press("0");
	await page.keyboard.press("ArrowLeft");
	await settled(page);
	expect((await gap()).x).not.toBeCloseTo(home.x, -1);
});

test("clicking a person in the room opens them, and a click on the wall opens the plan @T0", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await fake(page, (engine) => engine.setScenario("running"));
	await expect(page.getByTestId("studio-status")).toContainText("working.");
	await settled(page);
	// Below the name tag stands the person.
	const qa = await centre(tagOf(page, "qa"));
	await page.mouse.click(qa.x, qa.y + 42);
	await expect(page.getByTestId("studio-member-panel")).toHaveAttribute("data-studio-selected", "qa");
	await page.keyboard.press("]");
	await expect(page.getByTestId("studio-member-panel")).not.toHaveAttribute("data-studio-selected", "qa");
	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio-member-panel")).toHaveCount(0);

	await settled(page);
	const room = await centre(page.getByTestId("studio-room-view"));
	await expect(async () => {
		for (let x = 0.45; x < 0.75; x += 0.05) {
			await page.mouse.move(room.x - room.width / 2 + room.width * x, room.y - room.height * 0.2);
			if (await page.getByText("Open the steps").isVisible()) return;
		}
		throw new Error("no board under the pointer");
	}).toPass({ timeout: 10_000 });
	await page.mouse.down();
	await page.mouse.up();
	await expect(page.getByTestId("studio-plan")).toBeVisible();
});

test("someone with a question walks to your desk and back @T0", async ({ page }) => {
	// Below 20 frames a second people walk slower.
	test.slow();
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await settled(page, "qa");
	const lounge = await centre(tagOf(page, "qa"));
	await fake(page, (engine) => engine.setScenario("running"));
	await expect(page.getByTestId("studio-status")).toContainText("working.");
	await expect.poll(async () => Math.abs((await centre(tagOf(page, "qa"))).x - lounge.x), { timeout: 15_000 }).toBeGreaterThan(20);
	await settled(page, "qa");
	const desk = await centre(tagOf(page, "qa"));
	await fake(page, async (engine) => {
		const [job] = await engine.listJobs("notes-app");
		engine.setSeatWaiting(job.id, "qa", "Should dark mode follow the system?");
	});
	await expect(page.getByTestId("studio-status")).toContainText("QA needs an answer.");
	await expect(tagOf(page, "qa")).toHaveAttribute("data-mark", "waiting");
	await expect.poll(async () => Math.abs((await centre(tagOf(page, "qa"))).y - desk.y), { timeout: 45_000 }).toBeGreaterThan(80);
});

test("the room draws again after its graphics context is lost @T0", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await settled(page);
	const view = page.getByTestId("studio-room-view");
	const before = await view.screenshot();
	await page.evaluate(async () => {
		const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="studio-room-view"] canvas');
		const lose = canvas?.getContext("webgl2")?.getExtension("WEBGL_lose_context");
		if (!canvas || !lose) throw new Error("no WebGL context to lose");
		const lost = new Promise((done) => canvas.addEventListener("webglcontextlost", done, { once: true }));
		lose.loseContext();
		await lost;
		await new Promise((done) => setTimeout(done, 300));
		const restored = new Promise((done) => canvas.addEventListener("webglcontextrestored", done, { once: true }));
		lose.restoreContext();
		await restored;
	});
	await expect.poll(async () => (await view.screenshot()).equals(before), { timeout: 10_000 }).toBe(true);
});

test("the page works where WebGL doesn't @T0", async ({ page }) => {
	await page.addInitScript(() => {
		const original = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
			return kind.startsWith("webgl") ? null : (original as (...args: unknown[]) => unknown).call(this, kind, ...rest);
		} as typeof original;
	});
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await expect(page.getByText("This computer can’t show the 3D room.")).toBeVisible();
	await page.locator('[data-studio-member="captain"]').click();
	await expect(page.getByTestId("studio-member-panel")).toBeVisible();
});

test("a crew too big for the room still shows everyone in the row @T0", async ({ page }) => {
	await setupCrewStudio(page, projectId);
	await page.addInitScript(({ key, members }) => localStorage.setItem(key, JSON.stringify(members)), { key: MEMBERS_KEY(projectId), members: crewOf(24) });
	await page.goto(`/#/projects/${projectId}/studio`);
	await expect(page.locator("[data-studio-member]")).toHaveCount(24);
	await page.locator('[data-studio-member="extra-18"]').click();
	await expect(page.getByTestId("studio-member-panel")).toHaveAttribute("data-studio-selected", "extra-18");
});

test("Studio is not there for a project that can't have a crew @T0", async ({ page }) => {
	// The shell says so on the page instead: fork/map-and-studio.spec.ts.
	test.skip(shellOn, "requires shell disabled");
	await setupCrewStudio(page, projectId);
	await page.goto("/#/projects/no-such-project/studio");
	await expect(page).not.toHaveURL(/studio/);
	await expect(page.getByRole("dialog", { name: "Studio" })).toHaveCount(0);
});

test("the Studio window has the same page, and sends you to the main window for the rest @T0", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.addInitScript(() => {
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.crew.autoplay", "0");
		const calls: unknown[][] = [];
		const record = (name: string) => async (...args: unknown[]) => void calls.push([name, ...args]);
		Object.assign(window, {
			__studioCalls: calls,
			aoStudio: {
				popOut: record("popOut"), dockBack: record("dockBack"), focus: record("focus"), setKeepOnTop: record("setKeepOnTop"), openRoom: record("openRoom"), openSession: record("openSession"),
				state: async () => ({ projectId: "notes-app", keepOnTop: true }),
				onChange: () => () => undefined, onDockedBack: () => () => undefined, onShowRoom: () => () => undefined, onShowSession: () => () => undefined,
			},
		});
	});
	await installFakeAgent(page, { projectId, projectName: projectId, workers: [{ id: `${projectId}-seat-builder`, title: "Builder", mode: "chat", branch: "crew/dark-mode", status: "working", activity: "active" }] });
	await page.goto(`/studio.html#/studio/${projectId}`);
	const studio = page.getByRole("main", { name: "Studio" });
	await expect(studio.getByTestId("studio-status")).toContainText("The plan is ready.");
	await studio.getByRole("button", { name: "Approve plan" }).click();
	await expect(studio.getByTestId("studio-status")).toContainText("working.");
	await fake(page, (engine) => engine.setScenario("running"));
	await studio.locator('[data-studio-member="builder"]').click();
	await studio.getByRole("button", { name: "Open full session" }).click();
	await studio.getByRole("button", { name: "Keep on top" }).click();
	await studio.getByRole("button", { name: shellOn ? "Open crew session" : "Open the room" }).click();
	await studio.getByRole("button", { name: "Dock back" }).click();
	const calls = await page.evaluate(() => (window as unknown as { __studioCalls: unknown[][] }).__studioCalls);
	expect(calls.map(([name]) => name)).toEqual(["openSession", "setKeepOnTop", "openRoom", "dockBack"]);
	expect(calls[0][1]).toEqual({ projectId, sessionId: `${projectId}-seat-builder` });
	expect(errors).toEqual([]);
});

test("a Studio left open holds no more graphics memory over time, and closing it lets go @T0", async ({ page }) => {
	test.setTimeout(90_000);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.addInitScript(() => {
		const live = { createTexture: 0, createBuffer: 0 };
		Object.assign(window, { __gl: live });
		const gl = WebGL2RenderingContext.prototype as unknown as Record<string, (this: unknown, item?: unknown) => unknown>;
		for (const [make, free] of [["createTexture", "deleteTexture"], ["createBuffer", "deleteBuffer"]] as const) {
			const [create, remove] = [gl[make], gl[free]];
			gl[make] = function () { live[make] += 1; return create.call(this); };
			gl[free] = function (item) { if (item) live[make] -= 1; return remove.call(this, item); };
		}
	});
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	const canvas = await page.getByTestId("studio-room-view").locator("canvas").elementHandle();
	/** Everyone changes clothes, walks to work and back to a meeting. */
	const day = async () => {
		await fake(page, async (engine) => {
			const members = await engine.listMembers("notes-app");
			await engine.saveMembers("notes-app", members.map((member) => ({ ...member, look: member.look.startsWith("red") ? "blue.tuner" : "red.arranger" })));
			engine.setScenario("running");
		});
		await expect(page.getByTestId("studio-status")).toContainText("working.");
		await fake(page, (engine) => engine.setScenario("awaiting"));
		await expect(page.getByTestId("studio-status")).toContainText("The plan is ready.");
		await settled(page);
		return page.evaluate(() => ({ ...(window as unknown as { __gl: Record<string, number> }).__gl }));
	};
	await day();
	const early = await day();
	for (let i = 0; i < 4; i += 1) await day();
	expect(await day()).toEqual(early);

	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio-room")).toHaveCount(0);
	expect(await canvas?.evaluate((element) => (element as HTMLCanvasElement).getContext("webgl2")?.isContextLost())).toBe(true);
});
