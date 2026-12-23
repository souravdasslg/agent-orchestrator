// Fork addition (Plans): Playwright API route faking, fake EventSource stream,
// and fake window.aoPlans bridge for Plans e2e and soak specs.

import type { Page } from "@playwright/test";
import { PlansFake } from "../../src/renderer/lib/plans/plans-fake";
import type { PlanDetail } from "../../src/renderer/lib/plans/plans-types";
import { installFakeAgent } from "./fake-bridge";

export interface PlansRouteHarness {
	fake: PlansFake;
	listRequests: () => number;
	syncCustomPlans: () => Promise<void>;
	pushChange: (planId: string) => Promise<void>;
	stepPlan: (planId?: string) => Promise<void>;
	setDetail: (detail: PlanDetail) => void;
	bridgeState: () => Promise<{ open: boolean; planId: string | null; keepOnTop: boolean; openedTargets: unknown[] }>;
}

export interface InstallPlansRouteFakeOptions {
	customPlans?: Map<string, PlanDetail> | null;
	onListRequest?: () => void;
}

export async function installPlansRouteFake(
	page: Page,
	fake: PlansFake,
	opts?: InstallPlansRouteFakeOptions,
): Promise<void> {
	const customPlans = opts?.customPlans ?? null;
	await page.route("**/api/v1/plans**", async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		if (url.pathname === "/api/v1/plans") {
			const project = url.searchParams.get("project") ?? undefined;
			const older = url.searchParams.get("older") === "1";
			const source = url.searchParams.get("source") === "ao" ? "ao" : "all";
			opts?.onListRequest?.();
			if (customPlans) {
				const plans = Array.from(customPlans.values())
					.filter(
						(p) =>
							(!p.older || older) &&
							(!project || p.projectId === project) &&
							(source !== "ao" || p.source === "session" || p.source === "crew"),
					)
					.map(({ steps: _s, stages: _st, edges: _e, handoffs: _h, revisions: _r, ...summary }) => summary);
				await route.fulfill({ json: { plans } });
				return;
			}
			const plans = await fake.list({ projectId: project, older, source });
			await route.fulfill({ json: { plans } });
			return;
		}
		if (url.pathname.endsWith("/events")) {
			await route.abort();
			return;
		}
		const rest = url.pathname.slice("/api/v1/plans/".length);
		const segments = rest.split("/").map((s) => decodeURIComponent(s));
		const planId = segments[0] ?? "";

		if (req.method() === "POST" && segments[1] === "approve") {
			await fake.approveStructuredPlan(planId);
			await route.fulfill({ json: { plan: (await fake.get(planId)).structuredPlan } });
			return;
		}
		if (req.method() === "POST" && segments[1] === "checks" && segments[3] === "decide") {
			const body = (req.postDataJSON?.() ?? {}) as { decision?: "accept" | "tick" };
			await fake.decideStructuredCheck(planId, segments[2] ?? "", body.decision ?? "accept");
			await route.fulfill({ json: { check: { id: segments[2] ?? "", state: body.decision === "tick" ? "checked" : "accepted" } } });
			return;
		}
		if (req.method() === "POST" && segments[1] === "steps" && segments[3] === "send-back") {
			const body = (req.postDataJSON?.() ?? {}) as { note?: string };
			await fake.sendBackStructuredStep(planId, segments[2] ?? "", body.note);
			await route.fulfill({ json: { plan: (await fake.get(planId)).structuredPlan } });
			return;
		}
		if (req.method() === "GET" && segments[1] === "steps" && segments[3] === "evidence") {
			const evidence = await fake.getStepEvidence(planId, segments[2] ?? "");
			await route.fulfill({ json: evidence });
			return;
		}
		if (customPlans) {
			const found = customPlans.get(planId);
			if (!found) {
				await route.fulfill({ status: 404, json: { error: { code: "PLAN_NOT_FOUND", message: "Not found" } } });
				return;
			}
			await route.fulfill({ json: found });
			return;
		}
		try {
			const detail = await fake.get(planId);
			await route.fulfill({ json: detail });
		} catch {
			await route.fulfill({ status: 404, json: { error: { code: "PLAN_NOT_FOUND", message: "Not found" } } });
		}
	});
}

export async function setupPlansE2E(page: Page, opts?: { projectId?: string; plans?: PlanDetail[] }): Promise<PlansRouteHarness> {
	const projectId = opts?.projectId ?? "ao-demo";
	const fake = new PlansFake();
	const customPlans = opts?.plans ? new Map(opts.plans.map((p) => [p.id, structuredClone(p)])) : null;
	let listCount = 0;

	await installFakeAgent(page, {
		projectId,
		projectName: projectId,
		expandProject: true,
		workers: [
			{ id: "ao-demo-1", title: "Dark mode toggle", status: "working", branch: "feat/dark-mode" },
			{ id: "ao-demo-4", title: "Bump React to 19.2", status: "ready_to_merge", branch: "chore/react-19" },
		],
	});

	await page.addInitScript(() => {
		localStorage.setItem("ao.shell", "1");
		localStorage.setItem("ao.crew", "1");
		localStorage.setItem("ao.plans", "1");

		// Wrap installFakeAgent's EventSource so /api/v1/plans/events is controllable by specs.
		const BaseES = window.EventSource;
		const activePlanStreams: Array<{ emit: (type: string, data: string) => void }> = [];
		(window as unknown as { __aoPushPlanEvent?: (planId: string) => void }).__aoPushPlanEvent = (planId: string) => {
			for (const s of activePlanStreams) {
				s.emit("plans_changed", JSON.stringify({ planId }));
			}
		};

		class FakePlansEventSource {
			url: string;
			readyState = 1;
			private listeners = new Map<string, Set<EventListener>>();
			constructor(url: string | URL) {
				this.url = String(url);
				if (this.url.includes("/api/v1/plans/events")) {
					const handle = {
						emit: (type: string, data: string) => {
							const ev = new MessageEvent(type, { data });
							for (const fn of this.listeners.get(type) ?? []) fn(ev);
						},
					};
					activePlanStreams.push(handle);
					setTimeout(() => handle.emit("ready", "{}"), 0);
					return;
				}
				return new BaseES(url) as unknown as FakePlansEventSource;
			}
			addEventListener(type: string, fn: EventListener) {
				if (!this.listeners.has(type)) this.listeners.set(type, new Set());
				this.listeners.get(type)?.add(fn);
			}
			removeEventListener(type: string, fn: EventListener) {
				this.listeners.get(type)?.delete(fn);
			}
			close() {
				this.readyState = 2;
				this.listeners.clear();
			}
		}
		window.EventSource = FakePlansEventSource as unknown as typeof EventSource;

		// Fake window.aoPlans bridge for testing Pop out, Keep on top, Dock back, and target relay.
		const state = { open: false, planId: null as string | null, keepOnTop: false };
		const openedTargets: unknown[] = [];
		const changeListeners = new Set<(s: typeof state) => void>();
		const dockListeners = new Set<(planId: string | null) => void>();
		const targetListeners = new Set<(target: unknown) => void>();
		const notify = () => {
			for (const fn of changeListeners) fn({ ...state });
		};
		(window as unknown as { __aoPlansBridgeDebug?: () => unknown }).__aoPlansBridgeDebug = () => ({
			...state,
			openedTargets: [...openedTargets],
		});
		(window as unknown as { aoPlans?: unknown }).aoPlans = {
			async popOut(planId?: string) {
				state.open = true;
				state.planId = planId ?? null;
				notify();
			},
			async dockBack(planId?: string) {
				state.open = false;
				const target = planId ?? state.planId;
				state.planId = null;
				state.keepOnTop = false;
				notify();
				for (const fn of dockListeners) fn(target);
			},
			async focus() {},
			async setKeepOnTop(on: boolean) {
				state.keepOnTop = Boolean(on);
				notify();
			},
			async state() {
				return { ...state };
			},
			onChange(fn: (s: typeof state) => void) {
				changeListeners.add(fn);
				return () => changeListeners.delete(fn);
			},
			onDockedBack(fn: (planId: string | null) => void) {
				dockListeners.add(fn);
				return () => dockListeners.delete(fn);
			},
			async openTarget(target: unknown) {
				openedTargets.push(target);
				for (const fn of targetListeners) fn(target);
			},
			onShowTarget(fn: (target: unknown) => void) {
				targetListeners.add(fn);
				return () => targetListeners.delete(fn);
			},
		};
	});

	await installPlansRouteFake(page, fake, {
		customPlans,
		onListRequest: () => {
			listCount++;
		},
	});

	await page.route("**/api/v1/projects/*/crew/jobs", async (route) => {
		const url = new URL(route.request().url());
		const parts = url.pathname.split("/");
		const pid = parts[parts.length - 3] ?? projectId;
		const list = await fake.list({ projectId: pid, source: "ao" });
		const jobs = list
			.filter((p) => p.source === "crew" && p.jobId)
			.map((p) => ({
				id: p.jobId!,
				projectId: pid,
				title: p.title,
				inputText: p.title,
				phase: p.state === "waiting" ? "awaiting_approval" : p.state === "finished" ? "done" : "running",
				seats: [],
				tasks: [],
				createdAt: p.startedAt ?? new Date().toISOString(),
				updatedAt: p.updatedAt ?? new Date().toISOString(),
			}));
		await route.fulfill({ json: { jobs } });
	});

	await page.route("**/api/v1/projects/*/crew/jobs/*/approve", async (route) => {
		const parts = new URL(route.request().url()).pathname.split("/");
		const jobId = parts[parts.length - 2] ?? "";
		const pid = parts[parts.length - 5] ?? projectId;
		if (customPlans) {
			const p = customPlans.get(`crew.${jobId}`);
			if (p) {
				p.state = "running";
				if (p.steps?.[0]) p.steps[0].status = "in_progress";
			}
		} else {
			await fake.approveCrewPlan(jobId);
		}
		await route.fulfill({
			json: {
				id: jobId,
				projectId: pid,
				title: "Approved job",
				inputText: "Approved job",
				phase: "running",
				seats: [],
				tasks: [],
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString(),
			},
		});
	});

	return {
		fake,
		listRequests: () => listCount,
		async syncCustomPlans() {
			if (!customPlans) return;
			const all = Array.from(customPlans.values());
			await page.waitForFunction(() => Boolean((window as unknown as { __aoPlansFake?: unknown }).__aoPlansFake));
			await page.evaluate((details) => {
				(window as unknown as { __aoPlansFake?: { loadPlans(d: unknown[]): void } }).__aoPlansFake?.loadPlans(details);
			}, all);
		},
		async pushChange(planId: string) {
			const detail = customPlans?.get(planId);
			await page.evaluate(
				({ id, nextDetail }) => {
					if (nextDetail) {
						(window as unknown as { __aoPlansFake?: { upsertPlan(d: unknown): void } }).__aoPlansFake?.upsertPlan(
							nextDetail,
						);
					}
					(window as unknown as { __aoPushPlanEvent?: (p: string) => void }).__aoPushPlanEvent?.(id);
				},
				{ id: planId, nextDetail: detail },
			);
		},
		async stepPlan(planId = "session.ao-demo-1") {
			fake.step(planId);
			await page.evaluate((id) => {
				(window as unknown as { __aoPlansFake?: { step(p?: string): unknown } }).__aoPlansFake?.step(id);
				(window as unknown as { __aoPushPlanEvent?: (p: string) => void }).__aoPushPlanEvent?.(id);
			}, planId);
		},
		setDetail(detail: PlanDetail) {
			customPlans?.set(detail.id, structuredClone(detail));
		},
		async bridgeState() {
			return page.evaluate(() =>
				(window as unknown as { __aoPlansBridgeDebug: () => unknown }).__aoPlansBridgeDebug(),
			) as Promise<{ open: boolean; planId: string | null; keepOnTop: boolean; openedTargets: unknown[] }>;
		},
	};
}

/** Opens one plan in full from the Plans page, from whatever view the page is in. */
export async function openPlan(page: Page, planId: string): Promise<void> {
	const back = page.getByTestId("plans-back");
	if (await back.isVisible()) await back.click();
	await page.getByTestId("plans-board").waitFor();
	const row = page.getByTestId(`plan-row-${planId}`);
	const finished = page.getByTestId("plans-show-finished");
	if (!(await row.isVisible()) && (await finished.isVisible())) await finished.click();
	await row.click();
}
