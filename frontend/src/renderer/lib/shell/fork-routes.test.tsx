import { describe, expect, it } from "vitest";
import { STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import {
	isForkNavigateTarget,
	projectTabNavigateTarget,
	validateArchiveRouteParams,
	validateSearchRouteParams,
	type ForkNavigateTarget,
} from "./fork-routes";

describe("fork route validators and navigation targets", () => {
	it("parses search route query parameters", () => {
		expect(validateSearchRouteParams({ q: "login redirect" })).toEqual({ q: "login redirect" });
		expect(validateSearchRouteParams({ q: "" })).toEqual({ q: undefined });
		expect(validateSearchRouteParams({ q: 42 })).toEqual({ q: undefined });
		expect(validateSearchRouteParams({})).toEqual({ q: undefined });
	});

	it("parses archive route project filter parameters", () => {
		expect(validateArchiveRouteParams({ project: "ao-demo" })).toEqual({ project: "ao-demo" });
		expect(validateArchiveRouteParams({ project: STANDALONE_WORKSPACE_ID })).toEqual({ project: STANDALONE_WORKSPACE_ID });
		expect(validateArchiveRouteParams({ project: "" })).toEqual({ project: undefined });
		expect(validateArchiveRouteParams({ project: 123 })).toEqual({ project: undefined });
		expect(validateArchiveRouteParams({})).toEqual({ project: undefined });
	});

	it("maps every project tab shortcut to its route target", () => {
		expect(projectTabNavigateTarget("project-tab-board", "ao-demo")).toEqual({
			to: "/projects/$projectId",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-map", "ao-demo")).toEqual({
			to: "/projects/$projectId/map",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-studio", "ao-demo")).toEqual({
			to: "/projects/$projectId/studio",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-crew", "ao-demo")).toEqual({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-settings", "ao-demo")).toEqual({
			to: "/projects/$projectId/settings",
			params: { projectId: "ao-demo" },
		});
	});

	it("distinguishes fork NavigateTarget routes from upstream ones", () => {
		const forkTargets: ForkNavigateTarget[] = [
			{ to: "/needs-you" },
			{ to: "/plans" },
			{ to: "/pull-requests" },
			{ to: "/team" },
			{ to: "/archive", search: { project: "ao-demo" } },
			{ to: "/search", search: { q: "login" } },
			{ to: "/projects/$projectId/map", params: { projectId: "ao-demo" } },
			{ to: "/projects/$projectId/studio", params: { projectId: "ao-demo" } },
			{ to: "/projects/$projectId/crew", params: { projectId: "ao-demo" } },
			{ to: "/projects/$projectId/crew/manage", params: { projectId: "ao-demo" } },
		];
		for (const target of forkTargets) {
			expect(isForkNavigateTarget(target), target.to).toBe(true);
		}
		expect(isForkNavigateTarget({ to: "/" })).toBe(false);
		expect(isForkNavigateTarget({ to: "/settings" })).toBe(false);
		expect(isForkNavigateTarget({ to: "/projects/$projectId", params: { projectId: "ao-demo" } })).toBe(false);
	});
});
