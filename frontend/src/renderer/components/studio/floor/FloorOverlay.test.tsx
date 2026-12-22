// Fork addition (Crew). The floor's HTML over the drawing: name tags with what
// the boards put on them, and the lounge's chip for members past its spots.
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import boards from "../../../lib/studio/floor-boards.json";
import { GREEN, MUTED } from "../../../lib/studio/floor-colors";
import { type GridPoint, iso, layoutFloor } from "../../../lib/studio/floor-layout";
import { buildFloor } from "../../../lib/studio/floor-model";
import { BIG_CREW, BOARD_CREW, darkModeJob } from "../../../test/studio-fixtures";
import { FloorOverlay, STUDIO_PEN_MIME } from "./FloorOverlay";

describe("the floor's tags", () => {
	it("tags QA Next while the Builder holds the pen, as Studio-Main does", () => {
		const jobs = [darkModeJob()];
		const floor = buildFloor(jobs, BOARD_CREW);
		const { container } = render(<FloorOverlay floor={floor} layout={layoutFloor(floor)} jobs={jobs} members={BOARD_CREW} />);
		const tag = (id: string) => container.querySelector(`[data-floor-tag="${id}"]`);
		expect(tag("qa")?.querySelector(".studio-tag-sub")?.textContent).toBe("Next");
		expect(tag("builder")?.querySelector(".studio-tag-pen")).not.toBeNull();
		expect(tag("designer")?.querySelector(".studio-tag-sub")).toBeNull();
	});

	it("shows the members past the lounge's spots as one chip by the lounge table, as Edge-Big-Crew does", () => {
		const floor = buildFloor([], BIG_CREW);
		const layout = layoutFloor(floor);
		expect(layout.unplaced.length).toBeGreaterThan(0);
		const { container } = render(<FloorOverlay floor={floor} layout={layout} jobs={[]} members={BIG_CREW} />);
		const chip = container.querySelector<HTMLElement>(".studio-chip");
		const [x, y] = iso(boards.lounge.chip as unknown as GridPoint);
		expect(chip?.style.left).toBe(`${Math.round(x)}px`);
		expect(chip?.style.top).toBe(`${Math.round(y + 17)}px`);
		expect(chip?.querySelectorAll("[data-crew-face]")).toHaveLength(layout.unplaced.length);
		expect(chip?.textContent).toBe(`+${layout.unplaced.length}`);
	});

	it("marks each tag with its state and draws ready with Floor-Shipped's green tick", () => {
		const jobs = [darkModeJob()];
		const base = buildFloor(jobs, BOARD_CREW);
		const floor = {
			...base,
			people: base.people.map((person) => (person.memberId === "captain" ? { ...person, state: "ready" as const } : person)),
		};
		const { container } = render(<FloorOverlay floor={floor} layout={layoutFloor(floor)} jobs={jobs} members={BOARD_CREW} />);
		const tag = (id: string) => container.querySelector(`[data-floor-tag="${id}"]`);
		expect(tag("captain")?.getAttribute("data-floor-state")).toBe("ready");
		expect(tag("captain")?.querySelector("polyline")?.getAttribute("stroke")).toBe(GREEN);
		expect(tag("designer")?.getAttribute("data-floor-state")).toBe("done");
		expect(tag("designer")?.querySelector("polyline")?.getAttribute("stroke")).toBe(MUTED);
	});

	it("allows dragging the pen onto another writer's tag with the pen MIME type and ignores unrelated drags and read-only members", () => {
		const jobs = [darkModeJob()];
		const floor = buildFloor(jobs, BOARD_CREW);
		const onPenDrop = vi.fn();
		const onPenDragTarget = vi.fn();
		const { container } = render(
			<FloorOverlay
				floor={floor}
				layout={layoutFloor(floor)}
				jobs={jobs}
				members={BOARD_CREW}
				onPenDrop={onPenDrop}
				onPenDragTarget={onPenDragTarget}
			/>,
		);
		const pen = container.querySelector('[data-floor-pen="builder"]') as HTMLElement;
		expect(pen.getAttribute("draggable")).toBe("true");

		const qaTag = container.querySelector('[data-floor-tag="qa"]') as HTMLElement;

		// Unrelated text/plain drag is ignored.
		const plainDataTransfer = {
			types: ["text/plain"],
			getData: (type: string) => (type === "text/plain" ? "random text" : ""),
		};
		fireEvent.dragOver(qaTag, { dataTransfer: plainDataTransfer });
		expect(onPenDragTarget).not.toHaveBeenCalled();
		fireEvent.drop(qaTag, { dataTransfer: plainDataTransfer });
		expect(onPenDrop).not.toHaveBeenCalled();

		// Real pen drag carries STUDIO_PEN_MIME with jobId and fromMemberId.
		const store = new Map<string, string>();
		const penDataTransfer = {
			effectAllowed: "",
			setData: (type: string, value: string) => store.set(type, value),
			get types() {
				return Array.from(store.keys());
			},
			getData: (type: string) => store.get(type) ?? "",
		};
		fireEvent.dragStart(pen, { dataTransfer: penDataTransfer });
		expect(store.has(STUDIO_PEN_MIME)).toBe(true);

		fireEvent.dragOver(qaTag, { dataTransfer: penDataTransfer });
		expect(onPenDragTarget).toHaveBeenCalledWith("qa");
		fireEvent.drop(qaTag, { dataTransfer: penDataTransfer });
		expect(onPenDrop).toHaveBeenCalledWith({ jobId: jobs[0]!.id, toMemberId: "qa" });

		// Reviewer is read-only: drop is ignored.
		onPenDrop.mockClear();
		const revTag = container.querySelector('[data-floor-tag="reviewer"]') as HTMLElement;
		fireEvent.drop(revTag, { dataTransfer: penDataTransfer });
		expect(onPenDrop).not.toHaveBeenCalled();
	});
});
