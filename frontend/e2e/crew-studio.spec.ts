// Fork addition (Crew): Studio on the preview's fake crew engine, in a real
// browser: the 3D room answers the pointer and the keyboard, follows the
// crew, gives back its graphics memory, and works in its own window. The same
// holds for the office: AO_STUDIO_OFFICE=1 plays this file in there, on a
// computer with a graphics chip.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { crewOf } from "../src/renderer/test/studio-fixtures";
import { MEMBERS_KEY } from "../src/renderer/lib/crew/crew-fixtures";
import { fakeCrew as fake, setupCrewStudio } from "./support/crew-studio";
import { installFakeAgent } from "./support/fake-bridge";

const projectId = "notes-app";
const shellOn = process.env.VITE_AO_SHELL === "1";

const office = process.env.AO_STUDIO_OFFICE === "1";
/** How far below their name tag someone stands. */
const BELOW_TAG = office ? 22 : 42;

test.use({
	channel: "chrome",
	viewport: { width: 1440, height: 900 },
	...(office ? { launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] } } : {}),
});
test.beforeEach(async ({ page }) => {
	await page.addInitScript((room) => localStorage.setItem("ao.studio.office", localStorage.getItem("ao.studio.office") ?? room), office ? "on" : "off");
});

/** The office opens with you in it; from above it is looked at like the simple room. */
async function fromAbove(page: Page) {
	if (!office) return;
	await page.getByRole("button", { name: "Overview" }).and(page.locator(":enabled")).click({ timeout: 25_000 });
	await expect(page.getByRole("button", { name: "Walk in" })).toBeVisible();
}

const tagOf = (page: Page, memberId: string) => page.locator(`[data-studio-tag="${memberId}"]`);

async function centre(target: Locator) {
	const box = await target.boundingBox();
	if (!box) throw new Error("not on screen");
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
}

/** The largest difference between two pictures in any colour of any pixel, from 0 to 255. */
async function shadesApart(page: Page, one: Buffer, other: Buffer): Promise<number> {
	return page.evaluate(async (pictures) => {
		const [a, b] = await Promise.all(pictures.map(async (picture) => {
			const image = new Image();
			image.src = `data:image/png;base64,${picture}`;
			await image.decode();
			const canvas = new OffscreenCanvas(image.width, image.height);
			const context = canvas.getContext("2d");
			context?.drawImage(image, 0, 0);
			return context?.getImageData(0, 0, image.width, image.height).data ?? new Uint8ClampedArray();
		}));
		return a.length === b.length ? a.reduce((most, shade, index) => Math.max(most, Math.abs(shade - b[index])), 0) : 255;
	}, [one.toString("base64"), other.toString("base64")]);
}

/** Waits until nobody walks and the view stands still. */
async function settled(page: Page, memberId = "captain") {
	// The office takes a moment to open.
	await expect(tagOf(page, memberId)).toBeVisible({ timeout: 25_000 });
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
	await fromAbove(page);
	await settled(page);
	for (const memberId of ["captain", "designer", "builder", "qa", "reviewer", "pm"]) await expect(tagOf(page, memberId)).toBeVisible();

	await studio.getByRole("button", { name: "Review plan" }).click();
	await studio.getByRole("button", { name: "Approve plan" }).click();
	await expect(studio.getByTestId("studio-status")).toContainText("working.");
	await expect(studio.getByRole("textbox", { name: "Message the crew team" })).toBeVisible();

	if (office) await page.keyboard.press("m");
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
	await fromAbove(page);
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
	await fromAbove(page);
	await settled(page);
	// Below the name tag stands the person.
	const qa = await centre(tagOf(page, "qa"));
	await page.mouse.click(qa.x, qa.y + BELOW_TAG);
	await expect(page.getByTestId("studio-member-panel")).toHaveAttribute("data-studio-selected", "qa");
	await page.keyboard.press("]");
	await expect(page.getByTestId("studio-member-panel")).not.toHaveAttribute("data-studio-selected", "qa");
	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio-member-panel")).toHaveCount(0);

	await settled(page);
	const room = await centre(page.getByTestId("studio-room-view"));
	await expect(async () => {
		for (const y of [0.18, 0.24, 0.3]) for (let x = 0.4; x < 0.75; x += 0.05) {
			await page.mouse.move(room.x - room.width / 2 + room.width * x, room.y - room.height / 2 + room.height * y);
			if (await page.getByText("Open the steps").isVisible()) return;
		}
		throw new Error("no board under the pointer");
	}).toPass({ timeout: 10_000 });
	await page.mouse.down();
	await page.mouse.up();
	await expect(page.getByTestId("studio-plan")).toBeVisible();
});

test("someone with a question walks to you @T0", async ({ page }) => {
	// Below 20 frames a second people walk slower.
	test.slow();
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await fromAbove(page);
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
	await expect.poll(async () => {
		const now = await centre(tagOf(page, "qa"));
		return Math.hypot(now.x - desk.x, now.y - desk.y);
	}, { timeout: 45_000 }).toBeGreaterThan(80);
});

test("the room draws again after its graphics context is lost @T0", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	// The light in the office follows the clock.
	await page.clock.setFixedTime(new Date(2026, 5, 10, 12, 30));
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	await fromAbove(page);
	await settled(page);
	const view = page.getByTestId("studio-room-view");
	let before = await view.screenshot();
	// The last furniture may still be coming in.
	await expect.poll(async () => {
		const now = await view.screenshot();
		const same = now.equals(before);
		before = now;
		return same;
	}, { intervals: [1_500], timeout: 15_000 }).toBe(true);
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
	// A graphics chip may round a shade differently the second time.
	await expect.poll(async () => shadesApart(page, before, await view.screenshot()), { timeout: 10_000 }).toBeLessThanOrEqual(office ? 2 : 0);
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
	if (office) await studio.getByRole("button", { name: "Review plan" }).click();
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
	await fromAbove(page);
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

	if (office) await page.keyboard.press("m");
	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio-room")).toHaveCount(0);
	expect(await canvas?.evaluate((element) => (element as HTMLCanvasElement).getContext("webgl2")?.isContextLost())).toBe(true);
});

test("the office opens with you in it, and the overview is one key away", async ({ page }) => {
	test.skip(!office, "requires the office");
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}`);
	await page.getByTestId(shellOn ? "project-tab-studio" : "studio-button").click();
	const [overview, walkIn] = ["Overview", "Walk in"].map((name) => page.getByRole("button", { name }));
	await expect(overview).toBeEnabled({ timeout: 25_000 });
	// Nothing but the room: no panel and no buttons that turn it.
	await expect(page.getByTestId("studio-panel")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Show the whole room" })).toHaveCount(0);
	await expect(page.getByText("W A S D to walk")).toBeVisible();
	// The keys walk at once. Straight ahead, along the windows, the DJ looks up.
	await page.keyboard.down("Shift");
	await page.keyboard.down("w");
	await expect(page.locator('[data-studio-small-talk="dj"]')).toBeVisible({ timeout: 20_000 });
	await page.keyboard.up("w");
	await page.keyboard.up("Shift");

	await page.getByRole("button", { name: "Review plan" }).click();
	await expect(page.getByTestId("studio-plan")).toBeVisible();
	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio-panel")).toHaveCount(0);

	await page.keyboard.press("m");
	await expect(walkIn).toBeVisible();
	await expect(page.getByRole("button", { name: "Show the whole room" })).toBeVisible();
	// Escape leads back in first, and only then out of the Studio.
	await page.keyboard.press("Escape");
	await expect(overview).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("studio")).toBeHidden();
});

test("E uses what you stand at", async ({ page }) => {
	test.skip(!office, "requires the office");
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	// You arrive next to your own desk, whose screen shows the changes.
	const use = page.getByTestId("studio-use");
	await expect(use).toContainText("Open the changes", { timeout: 25_000 });
	await page.keyboard.press("e");
	await expect(page.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio-panel")).toHaveCount(0);
	// From above there is nothing within reach.
	await page.keyboard.press("m");
	await expect(page.getByRole("button", { name: "Walk in" })).toBeVisible();
	await expect(use).toHaveCount(0);
});

test("the simple room is one choice away, and stays chosen", async ({ page }) => {
	test.skip(!office, "requires the office");
	await setupCrewStudio(page, projectId);
	await page.goto(`/#/projects/${projectId}/studio`);
	const overview = page.getByRole("button", { name: "Overview" });
	await expect(overview).toBeEnabled({ timeout: 25_000 });
	await page.getByRole("button", { name: "Office options" }).click();
	await page.getByRole("menuitemradio", { name: "Simple room" }).click();
	await expect(overview).toHaveCount(0);
	await expect(page.getByTestId("studio-panel")).toBeVisible();
	await settled(page);
	await page.locator("body").press("Escape");
	await expect(page.getByTestId("studio")).toBeHidden();
	await page.goto(`/#/projects/${projectId}/studio`);
	await page.reload();
	await settled(page);
	await expect(overview).toHaveCount(0);
	await expect(page.getByTestId("studio-room-view").locator("canvas")).toHaveCount(1);
});
