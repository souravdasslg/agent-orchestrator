import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { CrewProjectSettings } from "./CrewProjectSettings";

const PROJECT = "notes";

function renderSettings() {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
	const saves: string[] = [];
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<CrewClientContext.Provider value={fake}>
				<CrewProjectSettings projectId={PROJECT} onSaveState={(state) => saves.push(state.phase)} />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { fake, saves };
}

function row(memberId: string): HTMLElement {
	const element = document.querySelector<HTMLElement>(`[data-crew-member="${memberId}"]`);
	if (!element) throw new Error(`No row for ${memberId}`);
	return element;
}

async function names(fake: ReturnType<typeof createCrewFake>) {
	return (await fake.listMembers(PROJECT)).map((member) => member.name);
}

describe("the Crew page in project settings", () => {
	it("lists the six default members with what calls each in", async () => {
		renderSettings();
		await screen.findByText("Designer");
		expect(document.querySelectorAll("[data-crew-member]")).toHaveLength(6);
		expect(row("captain").textContent).toContain("Called for Every job");
		expect(row("designer").textContent).toContain("figma.com, design, screen");
		expect(row("pm").textContent).toContain("feature, scope, decision, release notes");
	});

	it("edits a member and saves the change", async () => {
		const { fake, saves } = renderSettings();
		await screen.findByText("Builder");
		fireEvent.click(within(row("builder")).getByRole("button", { name: "Edit" }));
		fireEvent.change(screen.getByLabelText("What it does"), { target: { value: "Writes and ships the code" } });
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await waitFor(async () => expect((await fake.listMembers(PROJECT)).find((member) => member.id === "builder")?.description).toBe("Writes and ships the code"));
		expect(saves).toEqual(["saving", "saved"]);
	});

	it("never offers to remove the Captain", async () => {
		renderSettings();
		await screen.findByText("Captain");
		fireEvent.click(within(row("captain")).getByRole("button", { name: "Edit" }));
		expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
		expect(screen.queryByLabelText("Changes files")).toBeNull();
	});

	it("removes a member", async () => {
		const { fake } = renderSettings();
		await screen.findByText("Reviewer");
		fireEvent.click(within(row("reviewer")).getByRole("button", { name: "Edit" }));
		fireEvent.click(screen.getByRole("button", { name: "Remove" }));
		await waitFor(async () => expect(await names(fake)).toEqual(["Captain", "Designer", "Builder", "QA", "PM"]));
	});

	it("adds a new member with a face of its own", async () => {
		const { fake } = renderSettings();
		await screen.findByText("Captain");
		fireEvent.click(screen.getByRole("button", { name: "Add member" }));
		fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Docs writer" } });
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await waitFor(async () => expect(await names(fake)).toContain("Docs writer"));
		const crew = await fake.listMembers(PROJECT);
		const added = crew.find((member) => member.name === "Docs writer");
		const looks = crew.filter((member) => member.id !== added?.id).map((member) => member.look);
		expect(added).toMatchObject({ id: "docs-writer", role: "member", access: "writes" });
		expect(looks).not.toContain(added?.look);
	});

	it("imports a helper from .claude/agents once", async () => {
		const { fake } = renderSettings();
		await screen.findByText("Captain");
		fireEvent.click(screen.getByRole("button", { name: "Import from .claude/agents" }));
		const file = await waitFor(() => {
			const element = document.querySelector<HTMLElement>('[data-crew-agent-file="Accessibility"]');
			if (!element) throw new Error("not listed yet");
			return element;
		});
		fireEvent.click(within(file).getByRole("button", { name: "Add" }));
		await waitFor(async () => expect(await names(fake)).toContain("Accessibility"));
		await waitFor(() => expect(within(file).getByRole("button", { name: "Added" })).toHaveProperty("disabled", true));
		// An imported member reads and talks, and remembers the file it came from.
		const imported = (await fake.listMembers(PROJECT)).find((member) => member.name === "Accessibility");
		expect(imported).toMatchObject({ importedFrom: ".claude/agents/accessibility.md", access: "reads" });
	});
});
