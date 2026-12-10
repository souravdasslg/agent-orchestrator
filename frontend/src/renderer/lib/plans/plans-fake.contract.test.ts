// Fork addition (Plans). Contract check: verifies PlansFake outputs conform to
// generated OpenAPI schema.ts shapes and exercises engine selection & stepping.

import { describe, expect, it } from "vitest";
import type { components } from "../../../api/schema";
import { plansEngineFor } from "./plans-client";
import { formatPlanDurationMs, formatStepDuration } from "./plans-duration";
import { PlansFake } from "./plans-fake";

describe("PlansFake contract against schema.ts", () => {
	it("produces list and detail shapes assignable to generated OpenAPI types", async () => {
		const fake = new PlansFake();
		const active = await fake.list();
		const listEnvelope: components["schemas"]["ListPlansResponse"] = { plans: active };
		expect(listEnvelope.plans.length).toBeGreaterThanOrEqual(7);

		// Active list excludes older >24h Claude Code plans by default.
		expect(active.some((p) => p.older)).toBe(false);

		const withOlder = await fake.list({ older: true });
		expect(withOlder.some((p) => p.id === "cplan.older-migration" && p.older)).toBe(true);

		// Every plan in the list loads cleanly as a PlanDetailResponse.
		for (const item of withOlder) {
			const detail: components["schemas"]["PlanDetailResponse"] = await fake.get(item.id);
			expect(detail.id).toBe(item.id);
			expect(detail.source).toBe(item.source);
			expect(detail.title).toBe(item.title);
			expect(typeof detail.revision).toBe("number");
		}
	});

	it("steps a running plan forward and emits change events", async () => {
		const fake = new PlansFake();
		const seen: string[] = [];
		const unsub = fake.subscribe((ev) => seen.push(ev.planId));

		const before = await fake.get("session.dark-mode-toggle");
		expect(before.done).toBe(3);

		const after = fake.step("session.dark-mode-toggle");
		expect(after?.done).toBe(4);
		expect(after?.revision).toBe(before.revision + 1);
		expect(seen).toContain("session.dark-mode-toggle");

		unsub();
	});

	it("approves a waiting crew plan and moves it to running", async () => {
		const fake = new PlansFake();
		const waiting = await fake.get("crew.dark-mode-editor");
		expect(waiting.state).toBe("waiting");

		await fake.approveCrewPlan("dark-mode-editor");
		const running = await fake.get("crew.dark-mode-editor");
		expect(running.state).toBe("running");
		expect(running.steps?.[0]?.status).toBe("in_progress");
	});

	it("selects sample engine in browser preview or dev override, daemon when asked or outside preview", () => {
		expect(plansEngineFor({ preview: true, dev: false, asked: null })).toBe("sample");
		expect(plansEngineFor({ preview: true, dev: true, asked: "daemon" })).toBe("daemon");
		expect(plansEngineFor({ preview: false, dev: true, asked: null })).toBe("daemon");
		expect(plansEngineFor({ preview: false, dev: true, asked: "sample" })).toBe("sample");
		expect(plansEngineFor({ preview: false, dev: false, asked: "sample" })).toBe("daemon");
	});

	it("formats durations and straight-to-completed dash", () => {
		expect(formatPlanDurationMs(48_000)).toBe("48s");
		expect(formatPlanDurationMs(130_000)).toBe("2m 10s");
		expect(formatPlanDurationMs((3 * 3600 + 6 * 60) * 1000)).toBe("3h 06m");
		expect(formatStepDuration("2026-12-10T14:00:00Z", "2026-12-10T14:00:00Z")).toBe("—");
	});
});
