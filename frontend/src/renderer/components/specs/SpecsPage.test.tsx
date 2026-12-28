import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type SpecsClient, SpecsClientContext } from "../../lib/specs/specs-client";
import type { SpecRunEvent } from "../../lib/specs/spec-run";
import type { SpecRunMessage } from "../../lib/specs/spec-run-client";
import { SpecRunsFake } from "../../lib/specs/spec-run-fake";
import { SpecsFake } from "../../lib/specs/specs-fake";
import type { SpecRunInfo } from "../../lib/specs/specs-types";
import { SpecsPage } from "./SpecsPage";

const withRuns = (fake: SpecsFake): SpecsClient => Object.assign(fake, { runs: new SpecRunsFake("ao-demo", fake) });

function renderSpecsPage(fake = new SpecsFake()) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={qc}>
			<SpecsClientContext.Provider value={withRuns(fake)}>
				<SpecsPage projectId="ao-demo" />
			</SpecsClientContext.Provider>
		</QueryClientProvider>,
	);
}

async function openFeature(id: string) {
	fireEvent.click(await screen.findByTestId(`specs-tree-item-${id}`));
	return screen.findByTestId("specs-doc-pane");
}

const pickMenu = async (menu: string, item: string) => {
	fireEvent.pointerDown(await screen.findByTestId(menu), { button: 0, pointerType: "mouse" });
	fireEvent.click(await screen.findByTestId(item));
};

const openRule = (id: string) => {
	const rule = screen.getByTestId(`specs-req-${id}`);
	fireEvent.click(within(rule).getAllByRole("button")[0]!);
	return rule;
};

describe("SpecsPage", () => {
	beforeEach(() => localStorage.clear());

	it("starts with every feature in one line", async () => {
		renderSpecsPage();
		const row = await screen.findByTestId("specs-item-F-12");
		await waitFor(() => expect(row.textContent).toContain("Turns any report into a CSV file that opens in every spreadsheet app."));
		fireEvent.click(row);
		expect(await screen.findByTestId("specs-doc-pane")).toBeTruthy();
	});

	it("reads as plain sentences, with the exact rule, its files and its number on request", async () => {
		renderSpecsPage();
		await openFeature("F-12");

		expect(screen.getByTestId("specs-req-R-4").textContent).not.toMatch(/R-4|toolbar\.tsx/);
		const rule = openRule("R-4");
		expect(rule.textContent).toContain("Reports ›");
		expect(rule.textContent).not.toContain("F-3");
		expect(rule.textContent).toContain("toolbar.tsx");
		expect(within(rule).getByTestId("spec-reference").textContent).toBe("R-4");
	});

	it("shows more or less detail, and remembers which", async () => {
		renderSpecsPage();
		await openFeature("F-12");
		fireEvent.mouseDown(screen.getByTestId("specs-depth-short"), { button: 0 });
		expect(screen.queryByTestId("specs-req-R-1")).toBeNull();
		fireEvent.mouseDown(screen.getByTestId("specs-depth-full"), { button: 0 });
		expect(screen.getByTestId("specs-req-R-4").textContent).toContain("toolbar.tsx");
		expect(localStorage.getItem("ao.specs.depth")).toBe("full");
	});

	it("finds rules by their words and opens the one you pick", async () => {
		renderSpecsPage();
		await screen.findByTestId("specs-item-F-12");
		fireEvent.change(screen.getAllByTestId("specs-search")[0]!, { target: { value: "toolbar" } });
		await waitFor(() => expect(screen.queryByTestId("specs-item-F-9")).toBeNull());
		fireEvent.click(screen.getByRole("button", { name: /Export from the toolbar/ }));
		expect((await screen.findByTestId("specs-req-R-4")).dataset.on).toBe("true");
	});

	it("shows only the rules of the step you pick, and everything again after", async () => {
		renderSpecsPage();
		await openFeature("F-12");

		fireEvent.click(await screen.findByTestId("spec-step-failed"));
		expect(screen.getByTestId("specs-req-R-5")).toBeTruthy();
		expect(screen.queryByTestId("specs-req-R-1")).toBeNull();

		fireEvent.click(screen.getByTestId("spec-show-all"));
		expect(screen.getByTestId("specs-req-R-1")).toBeTruthy();
	});

	it("shows on the map what must be checked again, and takes a yes", async () => {
		renderSpecsPage();
		fireEvent.click(await screen.findByTestId("specs-view-graph"));
		fireEvent.click(await screen.findByTestId("spec-graph-node-F-9"));
		expect(await screen.findByTestId("spec-recheck-card")).toBeTruthy();

		fireEvent.click(screen.getByTestId("spec-dismiss-recheck"));
		await waitFor(() => expect(screen.queryByTestId("spec-recheck-card")).toBeNull());
	});

	it("edits a spec from its menu", async () => {
		const fake = new SpecsFake();
		const update = vi.spyOn(fake, "updateFeature");
		renderSpecsPage(fake);
		await openFeature("F-12");
		await pickMenu("specs-feature-menu", "specs-edit-btn");
		expect(await screen.findByTestId("specs-editor-wrap")).toBeTruthy();
		fireEvent.click(screen.getByTestId("specs-save"));
		await waitFor(() => expect(screen.queryByTestId("specs-editor-wrap")).toBeNull());
		expect(update).toHaveBeenCalledOnce();
	});

	it("loads only the file that changed after an edit elsewhere", async () => {
		const fake = new SpecsFake();
		const getFile = vi.spyOn(fake, "getFile");
		renderSpecsPage(fake);
		await openFeature("F-12");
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

	it("lets agents write the specs of a project without any, and saves only what is kept", async () => {
		globalThis.aoSpecRunDemo = { speed: 400 };
		const fake = new SpecsFake(true);
		renderSpecsPage(fake);
		fireEvent.click(await screen.findByTestId("specs-write-from-code"));

		const keep = await screen.findByRole("button", { name: /^Keep all/ }, { timeout: 4000 });
		expect((await fake.getTree("ao-demo")).features).toEqual([]);
		const [first] = screen.getAllByRole("checkbox");
		const boxes = screen.getAllByRole("checkbox").length;
		fireEvent.click(first!);
		expect(keep.textContent).toBe(`Keep ${boxes - 1}`);
		fireEvent.click(keep);

		await waitFor(async () => expect((await fake.getTree("ao-demo")).features).toHaveLength(boxes - 1));
		expect(await screen.findByTestId("specs-tree")).toBeTruthy();
	});

	it("goes on with a stopped run that found features, and starts one over that found none", async () => {
		const openRun = async (events: SpecRunEvent[]) => {
			const info = { id: "run-1", kind: "readable", state: "stopped" } as SpecRunInfo;
			const calls: string[] = [];
			const does = (name: string) => async (...args: unknown[]) => (calls.push([name, ...args.slice(1).map((a) => JSON.stringify(a))].join(" ")), info);
			const runs = Object.assign(new SpecRunsFake("ao-demo", new SpecsFake()), {
				current: async () => ({ run: info }),
				follow: (_projectId: string, _runId: string, onMessage: (message: SpecRunMessage) => void) => {
					onMessage({ seq: 1, state: "stopped", events });
					return () => undefined;
				},
				goOn: does("goOn"),
				discard: does("discard"),
				start: does("start"),
			});
			const { unmount } = render(
				<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
					<SpecsClientContext.Provider value={Object.assign(new SpecsFake(), { runs })}>
						<SpecsPage projectId="ao-demo" />
					</SpecsClientContext.Provider>
				</QueryClientProvider>,
			);
			return { calls, unmount };
		};
		const started: SpecRunEvent = { at: 1, type: "started", filesFound: 3 };
		const found: SpecRunEvent = { at: 2, type: "featureFound", featureId: "F-1", title: "Export" };

		const withFeatures = await openRun([started, found, { at: 3, type: "stopped" }]);
		fireEvent.click(await screen.findByRole("button", { name: "Write the rest" }));
		await waitFor(() => expect(withFeatures.calls).toEqual(['goOn "run-1"']));
		withFeatures.unmount();

		const without = await openRun([started, { at: 3, type: "stopped" }]);
		fireEvent.click(await screen.findByRole("button", { name: "Start again" }));
		await waitFor(() => expect(without.calls).toEqual(['discard "run-1"', 'start {"kind":"readable"}']));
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
