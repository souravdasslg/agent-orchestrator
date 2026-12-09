// Fork addition (Crew): unit tests for StudioFeed cross-job ordering and click-to-select jumps.

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrewRooms } from "../../hooks/useCrew";
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import { BOARD_CREW, darkModeJob } from "../../test/studio-fixtures";
import { StudioFeed } from "./StudioFeed";

describe("StudioFeed", () => {
	it("shows events across jobs newest on the right and selects the author/job on click", () => {
		const jobA = darkModeJob();
		const jobB: CrewJob = { ...jobA, id: "job-csv", title: "Export CSV" };
		const rooms: CrewRooms = new Map<string, CrewRoomMessage[]>([
			[
				jobA.id,
				[
					{
						id: "m1",
						jobId: jobA.id,
						sequence: 1,
						createdAt: "2026-12-09T10:00:00Z",
						author: { kind: "member", memberId: "designer" },
						kind: "handoff",
						text: "Designer handed the pen to Builder",
						mentions: ["builder"],
						handoff: { toId: "builder" },
					},
				],
			],
			[
				jobB.id,
				[
					{
						id: "m2",
						jobId: jobB.id,
						sequence: 1,
						createdAt: "2026-12-09T10:05:00Z",
						author: { kind: "member", memberId: "captain" },
						kind: "plan",
						text: "Captain posted a plan for Export CSV",
						mentions: [],
					},
				],
			],
		]);

		const onSelect = vi.fn();
		render(<StudioFeed jobs={[jobA, jobB]} rooms={rooms} members={BOARD_CREW} onSelect={onSelect} />);

		const items = screen.getAllByRole("button");
		expect(items).toHaveLength(2);
		expect(items[0].textContent).toContain("Designer handed the pen to Builder");
		expect(items[1].textContent).toContain("Captain posted a plan for Export CSV");

		fireEvent.click(items[1]);
		expect(onSelect).toHaveBeenCalledWith({ kind: "member", memberId: "captain", jobId: "job-csv" });
	});
});
