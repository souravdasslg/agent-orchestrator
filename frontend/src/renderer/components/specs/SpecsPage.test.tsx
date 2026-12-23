import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SpecsClientContext } from "../../lib/specs/specs-client";
import { SpecsFake } from "../../lib/specs/specs-fake";
import { SpecsPage } from "./SpecsPage";

function renderSpecsPage(fake = new SpecsFake()) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={qc}>
			<SpecsClientContext.Provider value={fake}>
				<SpecsPage projectId="ao-demo" />
			</SpecsClientContext.Provider>
		</QueryClientProvider>,
	);
}

async function openFeature(area: string, id: string) {
	const folder = await screen.findByTestId(`specs-tree-area-${area}`);
	if (folder.getAttribute("aria-expanded") !== "true") fireEvent.click(folder);
	fireEvent.click(await screen.findByTestId(`specs-tree-item-${id}`));
}

describe("SpecsPage", () => {
	it("reads as names: no numbers in the text, files only in the side panel", async () => {
		renderSpecsPage();
		await openFeature("reports", "F-12");

		const page = await screen.findByTestId("specs-doc-pane");
		expect(within(page).getByText("Turns any report into a CSV file that opens in every spreadsheet app.")).toBeTruthy();
		const rule = await screen.findByTestId("specs-req-R-4");
		fireEvent.click(within(rule).getByRole("button", { name: /Export from the toolbar/ }));

		expect(rule.textContent).toContain("Reports ›");
		expect(rule.textContent).not.toMatch(/F-3|R-4|toolbar\.tsx/);
		const side = screen.getByTestId("specs-side-rail");
		expect(side.textContent).toContain("toolbar.tsx");
		expect(within(side).getByTestId("spec-reference").textContent).toContain("F-12 R-4");
	});

	it("shows only the rules of the step you pick, and everything again after", async () => {
		renderSpecsPage();
		await openFeature("reports", "F-12");

		fireEvent.click(await screen.findByTestId("spec-step-failed"));
		expect(screen.getByTestId("specs-req-R-5")).toBeTruthy();
		expect(screen.queryByTestId("specs-req-R-1")).toBeNull();

		fireEvent.click(screen.getByTestId("spec-show-all"));
		expect(screen.getByTestId("specs-req-R-1")).toBeTruthy();
	});

	it("renders the feature tree, opens F-12, switches to Graph view, and dismisses recheck", async () => {
		renderSpecsPage();

		await openFeature("reports", "F-12");

		await waitFor(() => {
			expect(screen.getByTestId("specs-req-R-1")).toBeTruthy();
			expect(screen.getByTestId("specs-req-R-2")).toBeTruthy();
		});

		// Switch to Graph view and pick F-9 (recheck).
		fireEvent.mouseDown(screen.getByTestId("specs-view-graph"), { button: 0 });
		const f9Node = await screen.findByTestId("spec-graph-node-F-9");
		fireEvent.click(f9Node);
		expect(await screen.findByTestId("spec-recheck-card")).toBeTruthy();

		fireEvent.click(screen.getByTestId("spec-dismiss-recheck"));
		await waitFor(() => {
			expect(screen.queryByTestId("spec-recheck-card")).toBeNull();
		});
	});

	it("loads only the file that changed after an edit elsewhere", async () => {
		const fake = new SpecsFake();
		const getFile = vi.spyOn(fake, "getFile");
		renderSpecsPage(fake);
		await openFeature("reports", "F-12");
		const { features } = await fake.getTree("ao-demo");
		await waitFor(() => expect(getFile).toHaveBeenCalledTimes(features.length));

		const path = features.find((f) => f.featureId === "F-12")!.path;
		const { raw, hash } = await fake.getFile("ao-demo", path);
		getFile.mockClear();
		await fake.updateFeature("ao-demo", { path, content: raw.replace("Turns any report", "Turns every report"), expectedHash: hash, summary: "" });

		expect(await screen.findByText(/^Turns every report/)).toBeTruthy();
		expect(getFile.mock.calls.map((call) => call[1])).toEqual([path]);
	});

	it("opens a pending spec proposal and accepts it", async () => {
		renderSpecsPage();

		const propBtn = await screen.findByTestId("specs-open-proposal");
		fireEvent.click(propBtn);

		expect(await screen.findByTestId("spec-change-review")).toBeTruthy();
		expect(screen.getByTestId("spec-diff-viewer")).toBeTruthy();

		fireEvent.click(screen.getByTestId("spec-proposal-accept"));
		await waitFor(() => {
			expect(screen.queryByTestId("spec-change-review")).toBeNull();
		});
	});

	it("creates a new feature spec through the dialog", async () => {
		renderSpecsPage();
		fireEvent.click(await screen.findByTestId("specs-new-feature"));
		fireEvent.change(screen.getByTestId("specs-new-title"), { target: { value: "PDF export" } });
		fireEvent.change(screen.getByTestId("specs-new-area"), { target: { value: "reports" } });
		fireEvent.click(screen.getByTestId("specs-new-submit"));

		expect(await screen.findByTestId("specs-tree-item-F-17")).toBeTruthy();
	});

	it("offers to import the spec files of a project without specs, once", async () => {
		const fake = new SpecsFake();
		const getTree = fake.getTree.bind(fake);
		const empty = vi.spyOn(fake, "getTree").mockImplementation(async (projectId) => ({ projectId, highestFeatureId: 0, importableFiles: 3, features: [] }));
		vi.spyOn(fake, "importSpecs").mockImplementation(async () => {
			empty.mockImplementation(getTree);
			return { importedCount: 3 };
		});
		renderSpecsPage(fake);

		fireEvent.click(await screen.findByTestId("specs-import"));
		expect(await screen.findByTestId("specs-tree")).toBeTruthy();
		expect(screen.queryByTestId("specs-empty-state")).toBeNull();
	});

	it("opens a pending proposal even when the project has no features yet", async () => {
		const fake = new SpecsFake();
		const emptyClient = Object.assign(Object.create(Object.getPrototypeOf(fake)), fake, {
			getTree: async (projectId: string) => ({
				projectId,
				highestFeatureId: 0,
				features: [],
			}),
		}) as SpecsFake;
		renderSpecsPage(emptyClient);

		expect(await screen.findByTestId("specs-empty-state")).toBeTruthy();
		fireEvent.click(await screen.findByTestId("specs-open-proposal"));
		expect(await screen.findByTestId("spec-change-review")).toBeTruthy();
	});
});
