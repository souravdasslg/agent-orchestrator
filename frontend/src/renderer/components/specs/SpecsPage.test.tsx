import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SpecsClientContext } from "../../lib/specs/specs-client";
import { SpecsFake } from "../../lib/specs/specs-fake";
import { SpecsPage } from "./SpecsPage";

function renderSpecsPage(fake = new SpecsFake()) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return {
		fake,
		...render(
			<QueryClientProvider client={qc}>
				<SpecsClientContext.Provider value={fake}>
					<SpecsPage projectId="ao-demo" />
				</SpecsClientContext.Provider>
			</QueryClientProvider>,
		),
	};
}

describe("SpecsPage", () => {
	it("renders the feature tree, opens F-12, switches to Graph view, and dismisses recheck", async () => {
		renderSpecsPage();

		const f12Item = await screen.findByTestId("specs-tree-item-F-12");
		fireEvent.click(f12Item);

		await waitFor(() => {
			expect(screen.getByTestId("specs-req-R-1")).toBeTruthy();
			expect(screen.getByTestId("specs-req-R-2")).toBeTruthy();
		});

		// Switch to Graph view and pick F-9 (recheck).
		fireEvent.click(screen.getByTestId("specs-view-graph"));
		const f9Node = await screen.findByTestId("spec-graph-node-F-9");
		fireEvent.click(f9Node);
		expect(await screen.findByTestId("spec-recheck-card")).toBeTruthy();

		fireEvent.click(screen.getByTestId("spec-dismiss-recheck"));
		await waitFor(() => {
			expect(screen.queryByTestId("spec-recheck-card")).toBeNull();
		});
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
		await screen.findByTestId("specs-tree-item-F-12");

		fireEvent.click(screen.getByTestId("specs-new-feature"));
		fireEvent.change(screen.getByTestId("specs-new-title"), { target: { value: "PDF export" } });
		fireEvent.change(screen.getByTestId("specs-new-area"), { target: { value: "reports" } });
		fireEvent.click(screen.getByTestId("specs-new-submit"));

		expect(await screen.findByTestId("specs-tree-item-F-17")).toBeTruthy();
	});
});
