// Fork addition (Team). Connecting a team, seeing it in the room and in the
// list, and what happens when its program closes.
import { expect as baseExpect, test } from "@playwright/test";
import { installFakeAgent } from "../support/fake-bridge";
import { keepTeamStream, TeamProgramStub } from "../support/team-program";

// The test browser draws the 3D room without a graphics card, which holds the page up while other specs run beside it.
const expect = baseExpect.configure({ timeout: 15_000 });

test.use({ viewport: { width: 1440, height: 900 } });

const team = new TeamProgramStub();
test.afterEach(() => team.close());

test("a team is connected in Settings, seen in the Studio and the list, and comes back after its program was closed", async ({ page }) => {
	test.skip(process.env.VITE_AO_SHELL !== "1", "requires VITE_AO_SHELL=1");
	team.tell({ person: "Kim", doing: "running", at: Date.now() - 40 * 60_000 });
	team.tell({ person: "Sam", doing: "writing" });
	team.tell({ person: "Ada", doing: "other", state: "waiting" });
	await team.open();

	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "0");
		localStorage.setItem("ao.theme", "dark");
	});
	await keepTeamStream(page, () => installFakeAgent(page, { projectId: "ao-demo", projectName: "ao-demo", expandProject: true, workers: [] }));
	await page.goto("/#/");

	// Nothing about a team shows until one is connected.
	await expect(page.getByTestId("shell-menu-home")).toBeVisible({ timeout: 15_000 });
	await expect(page.getByTestId("shell-menu-team")).toHaveCount(0);

	// The program draws its own settings, in our colours and at its own height.
	await page.getByRole("button", { name: /^Settings/ }).first().click();
	await page.getByRole("button", { name: "Team", exact: true }).click();
	await page.getByLabel("Connect your team").fill(team.address);
	await page.getByRole("button", { name: "Connect", exact: true }).click();
	const frame = page.getByTestId("team-frame");
	await expect(frame).toHaveCSS("height", "432px");
	const program = frame.contentFrame();
	await expect(program.locator("body")).toHaveAttribute("data-mode", "dark");
	await program.getByRole("button", { name: "Share" }).focus();
	await page.keyboard.press("Escape");
	await expect(frame).toHaveCount(0);

	// The room: you, and everyone the program told about.
	await page.getByTestId("shell-menu-team").click();
	await expect(page).toHaveURL(/#\/team$/);
	await expect(page.getByTestId("team-counts")).toHaveText("1 working, 2 not right now");
	await expect(page.getByTestId("shell-menu-team-count")).toHaveText("1");
	await expect(page.getByTestId("studio-room-view").locator("canvas")).toBeVisible();
	const row = page.getByTestId("studio-crew-row");
	await expect(row.getByRole("button")).toHaveCount(4);
	await row.getByRole("button", { name: /^Sam/ }).click();
	await expect(page.getByTestId("team-person")).toContainText("Writing code, with Claude");
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("team-person")).toHaveCount(0);
	await expect(page).toHaveURL(/#\/team$/);

	// The list, live.
	await page.getByRole("tab", { name: "List" }).click();
	const person = (id: string) => page.locator(`[data-team-person="${id}"]`);
	await expect(person("kim")).toContainText("Last: running something");
	team.tell({ person: "Noor", doing: "planning" });
	await expect(person("noor")).toContainText("Planning");

	// Closed, and open again.
	await team.close();
	await expect(page.getByTestId("team-lost")).toContainText("Lost the connection at");
	await expect(person("sam")).toContainText("Last seen");
	await team.open();
	await page.getByRole("button", { name: "Try now" }).click();
	await expect(page.getByTestId("team-lost")).toHaveCount(0);
	await expect(person("sam")).toContainText("Working");

	// Still connected, and still on the list, after a restart.
	await page.reload();
	await expect(person("sam")).toContainText("Working");
});
