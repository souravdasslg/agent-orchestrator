// Fork addition (Plans). Contract check: verifies PlansFake outputs conform to
// generated OpenAPI schema.ts shapes and runtime openapi.yaml enum values.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { components } from "../../../api/schema";
import { defaultPlansClient, mapPlanSummary, plansEngineFor } from "./plans-client";
import { formatPlanDurationMs, formatStepDuration } from "./plans-duration";
import { getSharedPlansFake, PlansFake } from "./plans-fake";

function readOpenApiPropertyEnum(yamlText: string, schemaName: string, propName: string): string[] {
	const lines = yamlText.split(/\r?\n/);
	let inSchema = false;
	let inProp = false;
	let inEnum = false;
	const values: string[] = [];

	for (const line of lines) {
		if (/^    [A-Za-z0-9_]+:$/.test(line)) {
			if (inSchema) break;
			inSchema = line === `    ${schemaName}:`;
			continue;
		}
		if (!inSchema) continue;
		if (/^        [A-Za-z0-9_]+:$/.test(line)) {
			if (inProp) break;
			inProp = line === `        ${propName}:`;
			continue;
		}
		if (!inProp) continue;
		if (line.trim() === "enum:") {
			inEnum = true;
			continue;
		}
		if (inEnum) {
			const m = /^\s+- (.+)$/.exec(line);
			if (m) {
				values.push(m[1].trim().replace(/^["']|["']$/g, ""));
			} else if (line.trim() !== "") {
				break;
			}
		}
	}
	return values;
}

describe("PlansFake contract against schema.ts and openapi.yaml", () => {
	it("produces list and detail shapes assignable to OpenAPI types with valid runtime enum values", async () => {
		const specPath = path.resolve(process.cwd(), "../backend/internal/httpd/apispec/openapi.yaml");
		const yamlText = readFileSync(specPath, "utf8");
		const allowedSources = new Set(readOpenApiPropertyEnum(yamlText, "PlanSummary", "source"));
		const allowedStates = new Set(readOpenApiPropertyEnum(yamlText, "PlanSummary", "state"));
		const allowedStepStatuses = new Set(readOpenApiPropertyEnum(yamlText, "PlanTimedStep", "status"));

		expect(allowedSources.size).toBeGreaterThanOrEqual(4);
		expect(allowedStates.size).toBeGreaterThanOrEqual(4);
		expect(allowedStepStatuses.size).toBeGreaterThanOrEqual(4);

		for (const scenario of ["default", "states"] as const) {
			const fake = new PlansFake();
			fake.setScenario(scenario);
			const active = await fake.list();
			const listEnvelope: components["schemas"]["ListPlansResponse"] = { plans: active };
			expect(listEnvelope.plans.length).toBeGreaterThanOrEqual(7);

			// Active list excludes older >24h Claude Code plans by default.
			expect(active.some((p) => p.older)).toBe(false);

			const withOlder = await fake.list({ older: true });
			expect(withOlder.some((p) => p.id === "cplan.older-migration" && p.older)).toBe(true);

			// Every plan and step must match runtime enums from openapi.yaml and the daemon's ID scheme.
			for (const item of withOlder) {
				expect(allowedSources.has(item.source)).toBe(true);
				expect(allowedStates.has(item.state)).toBe(true);
				if (item.source === "session") {
					expect(item.sessionId).toBeTruthy();
					expect(item.id).toBe(`session.${item.sessionId}`);
				} else if (item.source === "crew") {
					expect(item.jobId).toBeTruthy();
					expect(item.id).toBe(`crew.${item.jobId}`);
				} else if (item.source === "claude_plan") {
					expect(item.id.startsWith("cplan.")).toBe(true);
				} else if (item.source === "claude_tasks") {
					expect(item.id.startsWith("ctasks.")).toBe(true);
				}
				for (const st of item.stepStates ?? []) {
					expect(allowedStepStatuses.has(st)).toBe(true);
				}
				const detail: components["schemas"]["PlanDetailResponse"] = await fake.get(item.id);
				expect(detail.id).toBe(item.id);
				expect(allowedSources.has(detail.source)).toBe(true);
				expect(allowedStates.has(detail.state)).toBe(true);
				for (const step of detail.steps ?? []) {
					expect(allowedStepStatuses.has(step.status)).toBe(true);
				}
				expect(typeof detail.revision).toBe("number");
			}
		}
	});

	it("steps a running plan forward using the real wall clock and emits change events", async () => {
		const fake = new PlansFake();
		const seen: string[] = [];
		const unsub = fake.subscribe((ev) => seen.push(ev.planId));

		const before = await fake.get("session.ao-demo-1");
		expect(before.done).toBe(3);

		const beforeStepMs = Date.now();
		const after = fake.step("session.ao-demo-1");
		const afterStepMs = Date.now();
		expect(after?.done).toBe(4);
		expect(after?.revision).toBe(before.revision + 1);
		expect(seen).toContain("session.ao-demo-1");
		// Clock stays anchored to real Date.now(), never leaping ahead into the future.
		const updatedMs = Date.parse(after?.updatedAt ?? "");
		expect(updatedMs).toBeGreaterThanOrEqual(beforeStepMs - 5);
		expect(updatedMs).toBeLessThanOrEqual(afterStepMs + 5);

		unsub();
	});

	it("approves a waiting crew plan and moves it to running", async () => {
		const fake = new PlansFake();
		const waiting = await fake.get("crew.job-1");
		expect(waiting.state).toBe("waiting");

		await fake.approveCrewPlan("job-1");
		const running = await fake.get("crew.job-1");
		expect(running.state).toBe("running");
		expect(running.steps?.[0]?.status).toBe("in_progress");
	});

	it("selects sample engine in browser preview or dev override, daemon outside preview", () => {
		expect(plansEngineFor({ preview: true, dev: false, asked: null })).toBe("sample");
		expect(plansEngineFor({ preview: true, dev: true, asked: "daemon" })).toBe("sample");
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

	it("returns a stable singleton sample client reference across calls", () => {
		expect(getSharedPlansFake()).toBe(getSharedPlansFake());
		expect(defaultPlansClient()).toBe(defaultPlansClient());
	});

	it("surfaces unknown plan enum values instead of silently normalizing them", () => {
		expect(() =>
			mapPlanSummary({
				id: "session.bad",
				source: "unknown_source" as "session",
				title: "Bad",
				state: "running",
				done: 0,
				total: 1,
				older: false,
			}),
		).toThrow(/Unexpected plans source: unknown_source/);
	});
});
