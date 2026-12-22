import { describe, expect, it } from "vitest";
import daemonRule from "../../../../../backend/internal/domain/testdata/crew_observed_model.json";
import { appI18n } from "../../i18n";
import type { CrewMember } from "../../types/crew";
import { formatCrewMemberConfig, formatCrewSeatModel, resolveSessionObservedModel, summarizeCrewJobModels } from "./crew-model-label";

const t = appI18n.t.bind(appI18n);

describe("crew model labels", () => {
	it("prefers a newer observed report over an older reroute, and the reverse", () => {
		const page = { settings: {}, observedModel: "claude-opus-5-6", observedEffort: "xhigh", observedModelAt: "2026-12-22T09:05:00Z" };
		expect(resolveSessionObservedModel({ ...page, modelReroute: { toModel: "claude-opus-5-5", at: "2026-12-22T09:00:00Z" } })).toEqual({ model: "claude-opus-5-6", effort: "xhigh" });
		expect(resolveSessionObservedModel({ ...page, modelReroute: { toModel: "claude-opus-5-5", at: "2026-12-22T09:10:00Z" } }).model).toBe("claude-opus-5-5");
	});

	it("drops a reroute once a later turn reports no model, as Codex does", () => {
		const page = { settings: { model: "gpt-6.3" }, modelReroute: { toModel: "gpt-6-mini", at: "2026-12-22T09:00:00Z" } };
		expect(resolveSessionObservedModel(page).model).toBe("gpt-6-mini");
		expect(resolveSessionObservedModel({ ...page, observedModelAt: "2026-12-22T08:59:00Z" }).model).toBe("gpt-6-mini");
		expect(resolveSessionObservedModel({ ...page, observedModelAt: "2026-12-22T09:01:00Z" }).model).toBe("gpt-6.3");
	});

	it("takes a reroute whose time is missing or unreadable as older than a report", () => {
		const report = { observedModel: "claude-opus-5-6", observedModelAt: "2026-12-22T09:00:00Z" };
		for (const at of ["", "soon"]) {
			expect(resolveSessionObservedModel({ ...report, modelReroute: { toModel: "claude-sonnet-5-6", at } }).model).toBe("claude-opus-5-6");
		}
	});

	it.each(daemonRule)("picks the model the daemon picks: $name", ({ observed, reroute, want }) => {
		expect(
			resolveSessionObservedModel({ settings: {}, observedModel: observed?.model, observedEffort: observed?.effort, observedModelAt: observed?.observedAt, modelReroute: reroute }),
		).toEqual(want);
	});

	it("names a Claude model as Claude does, and keeps an ID it cannot name", () => {
		const label = (observedModel: string) => formatCrewSeatModel({ harness: "claude-code", observedModel }, undefined, t).label;
		expect(label("claude-opus-5-6")).toBe("Claude Code · Opus 5.6");
		expect(label("claude-preview-x")).toBe("Claude Code · claude-preview-x");
		expect(formatCrewMemberConfig({ harness: "claude-code", model: "claude-opus-5-6", effort: "" }, t)).toBe("Claude Code · Opus 5.6");
	});

	it("fills only what the provider has not reported, and marks it configured", () => {
		const seat = { harness: "claude-code", configuredModel: "claude-opus-5-6", configuredEffort: "high" };
		expect(formatCrewSeatModel({ ...seat, observedModel: "claude-opus-5-5" }, undefined, t)).toMatchObject({ label: "Claude Code · Opus 5.5 · High (configured)", source: "observed" });
		expect(formatCrewSeatModel({ ...seat, observedEffort: "low" }, undefined, t)).toMatchObject({ label: "Claude Code · Opus 5.6 (configured) · Low", source: "observed" });
		expect(formatCrewSeatModel(seat, undefined, t)).toMatchObject({ label: "Claude Code · Opus 5.6 · High (configured)", source: "configured" });
	});

	it("does not give a seat the model of an agent it no longer runs", () => {
		const member = { harness: "claude-code", model: "claude-opus-5-6", effort: "high" } as const;
		expect(formatCrewSeatModel({ harness: "codex" }, member, t)).toMatchObject({ label: "Codex · Not reported yet", source: "unreported" });
	});

	it("counts models in the header, not the ways they are labelled", () => {
		const members = [{ id: "a", name: "A" }, { id: "b", name: "B" }] as CrewMember[];
		const seats = [
			{ memberId: "a", state: "idle" as const, harness: "codex", configuredModel: "gpt-6.3", configuredEffort: "high" },
			{ memberId: "b", state: "idle" as const, harness: "codex", observedModel: "gpt-6.3", observedEffort: "high" },
		];
		expect(summarizeCrewJobModels({ seats }, members, t).label).toBe("Codex · gpt-6.3 · High");
		expect(summarizeCrewJobModels({ seats: [seats[0]!, { ...seats[1]!, observedModel: "gpt-7" }] }, members, t).label).toBe("Codex · gpt-7 · High +1");
	});
});
