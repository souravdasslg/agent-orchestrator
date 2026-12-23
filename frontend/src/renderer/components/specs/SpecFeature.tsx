// Fork addition (Specs): one feature as an article: what it does, its steps, its rules in plain sentences, and what surrounds it.
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { formatTimeCompact } from "../../lib/format-time";
import type { SpecFlowNode } from "../../lib/specs/spec-flow";
import { areaLabel } from "../../lib/specs/spec-map";
import {
	linksForFeature,
	NO_SELECTION,
	readingTime,
	SPEC_DEPTHS,
	type SpecDepth,
	type SpecFeatureView,
	type SpecReading,
	type SpecSelection,
} from "../../lib/specs/spec-view";
import { useSpecHistory } from "../../lib/specs/specs-client";
import { MermaidBlock } from "../chat/MermaidBlock";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { SpecFlowView } from "./SpecFlowView";
import { SpecRule } from "./SpecRule";
import { RecheckBanner, SpecStatusLabel } from "./SpecStatus";
import { SpecSteps, useReadingPlace } from "./SpecSteps";
import { SpecText, type OpenSpec } from "./SpecText";

const DEPTH_LABELS = { short: "specs.depth.short", normal: "specs.depth.normal", full: "specs.depth.full" } as const;
/** A longer reason for being is read at the end instead. */
/** When more rules need another look, the line at the top says it once for all of them. */
const MARKED_RECHECKS = 3;
const SHORT_WHY = 260;

export function SpecFeature({
	projectId,
	view,
	views,
	depth,
	selection,
	reading,
	openRules,
	scrollTo,
	tracksTests,
	actions,
	editor,
	filterNote,
	historyOpen,
	dismissing,
	onDepth,
	onSelect,
	onToggleRule,
	onOpen,
	onOpenPlan,
	onSimplify,
	onStillRight,
}: {
	projectId: string;
	view: SpecFeatureView;
	views: ReadonlyMap<string, SpecFeatureView>;
	depth: SpecDepth;
	selection: SpecSelection;
	reading: SpecReading;
	openRules: ReadonlySet<string>;
	/** The rule to bring into view. A new object asks again. */
	scrollTo: { featureId: string; ruleId: string } | null;
	tracksTests: boolean;
	actions: ReactNode;
	editor: ReactNode;
	/** Says that only some rules are shown, and lets go of it. */
	filterNote: ReactNode;
	historyOpen: boolean;
	dismissing: boolean;
	onDepth: (depth: SpecDepth) => void;
	onSelect: (next: SpecSelection) => void;
	onToggleRule: (ruleId: string) => void;
	onOpen: OpenSpec;
	onOpenPlan?: (planId: string) => void;
	/** Has agents write a short version. Missing when that cannot be done now. */
	onSimplify?: () => void;
	onStillRight: (ruleId?: string) => void;
}) {
	const { t } = useTranslation();
	const page = useRef<HTMLDivElement | null>(null);
	const { focused, groups } = reading;
	const here = useReadingPlace(page, `${view.id} ${depth} ${groups.length}`);

	useEffect(() => {
		const box = page.current;
		if (!box) return;
		if (scrollTo?.featureId === view.id) box.querySelector(`[data-rule="${scrollTo.ruleId}"]`)?.scrollIntoView({ block: "center" });
		else box.scrollTop = 0;
	}, [view.id, scrollTo]);

	const goTo = useRef<string | null>(null);
	useEffect(() => {
		if (!goTo.current) return;
		page.current?.querySelector(`[data-part="${CSS.escape(goTo.current)}"]`)?.scrollIntoView({ block: "start" });
		goTo.current = null;
	});

	const text = (value: string) => <SpecText text={value} view={view} views={views} onOpen={onOpen} />;
	const stepId = selection.focus?.kind === "step" ? selection.focus.id : null;
	const pickStep = (node: SpecFlowNode) => onSelect(stepId === node.id ? NO_SELECTION : { ruleId: null, focus: { kind: "step", id: node.id } });
	const steps = view.parts.filter((p) => p.name);
	const markRechecks = view.rules.filter((r) => r.recheck).length <= MARKED_RECHECKS;
	const seconds = readingTime(view, depth);
	const time = seconds < 55 ? t("specs.depth.seconds", { count: Math.max(10, Math.round(seconds / 10) * 10) }) : t("specs.depth.minutes", { count: Math.round(seconds / 60) || 1 });
	const whyFirst = view.why && view.why !== view.summary && view.why.length <= SHORT_WHY && !view.why.startsWith(view.summary);

	return (
		<div ref={page} className="sp-page" data-testid="specs-doc-pane">
			<article className="sp-art">
				<header>
					<div className="sp-meta">
						<SpecStatusLabel status={view.status} />
						<span>{areaLabel(view.area)}</span>
						<span className="sp-actions">{actions}</span>
					</div>
					<h2>{view.title}</h2>
					{view.summary ? <p className="sp-lead">{text(view.summary)}</p> : null}
					{whyFirst ? <p className="sp-lead sp-lead-why">{text(view.why)}</p> : null}
					{view.recheck.length > 0 ? <RecheckBanner changed={view.recheck} dismissing={dismissing} onDismiss={() => onStillRight()} /> : null}
				</header>
				{editor ? (
					<div className="sp-editor" data-testid="specs-editor-wrap">
						{editor}
					</div>
				) : historyOpen ? (
					<SpecHistory projectId={projectId} view={view} />
				) : (
					<>
						<div className="sp-depth">
							<Tabs value={depth} onValueChange={(value) => onDepth(value as SpecDepth)}>
								<TabsList variant="segmented" aria-label={t("specs.depth.label")}>
									{SPEC_DEPTHS.map((d) => (
										<TabsTrigger key={d} value={d} data-testid={`specs-depth-${d}`}>
											{t(DEPTH_LABELS[d])}
										</TabsTrigger>
									))}
								</TabsList>
							</Tabs>
							<span className="sp-muted">{time}</span>
							{filterNote}
						</div>
						{!view.hasOutline && view.rules.length > 2 && onSimplify ? (
							<div className="sp-simplify">
								<span>{t("specs.simplify.offer")}</span>
								<Button type="button" variant="secondary" size="sm" data-testid="specs-simplify" onClick={onSimplify}>
									{t("specs.simplify.do")}
								</Button>
							</div>
						) : null}
						{steps.length > 1 && !focused ? (
							<SpecSteps
								parts={steps}
								here={depth === "short" ? null : here}
								onGo={(part) => {
									goTo.current = part.id;
									onDepth(depth === "short" ? "normal" : depth);
									onSelect({ ...NO_SELECTION });
								}}
							/>
						) : null}
						{view.flow && depth !== "short" ? (
							<SpecFlowView flow={view.flow} view={view} stepId={stepId} ruleId={selection.ruleId} onStep={pickStep} />
						) : view.flowSource && depth !== "short" ? (
							<div className="sp-flow">
								<MermaidBlock code={view.flowSource} />
							</div>
						) : null}
						{depth === "short" ? null : (
							<>
								{groups.map((group) => (
									<section key={group.id} className="sp-sec" data-part={group.id}>
										{group.name || view.hasOutline || focused ? (
											<div className="sp-sec-head">
												<h3>
													{group.name ?? t("specs.tree.otherRules")}
													{group.caption ? <span>{group.caption}</span> : null}
												</h3>
												{focused ? (
													<Pressable className="sp-link" data-testid="spec-show-all" onClick={() => onSelect(NO_SELECTION)}>
														{t("specs.reader.showAll")}
													</Pressable>
												) : null}
											</div>
										) : null}
										{group.rules.map((rule) => (
											<SpecRule
												key={rule.id}
												projectId={projectId}
												featureId={view.id}
												rule={rule}
												open={depth === "full" || openRules.has(rule.id)}
												tracksTests={tracksTests}
												recheck={markRechecks ? rule.recheck : ""}
												dismissing={dismissing}
												text={text}
												onToggle={() => onToggleRule(rule.id)}
												onStillRight={() => onStillRight(rule.id)}
											/>
										))}
									</section>
								))}
								{groups.length === 0 ? <p className="sp-none">{view.rules.length === 0 ? t("specs.detail.noRequirements") : t("specs.reader.noMatch")}</p> : null}
								<Around view={view} views={views} whyShown={Boolean(whyFirst)} text={text} onOpen={onOpen} onOpenPlan={onOpenPlan} />
							</>
						)}
					</>
				)}
			</article>
		</div>
	);
}

function Around({
	view,
	views,
	whyShown,
	text,
	onOpen,
	onOpenPlan,
}: {
	view: SpecFeatureView;
	views: ReadonlyMap<string, SpecFeatureView>;
	whyShown: boolean;
	text: (value: string) => ReactNode;
	onOpen: OpenSpec;
	onOpenPlan?: (planId: string) => void;
}) {
	const { t } = useTranslation();
	const { entry } = view;
	const worksWith = linksForFeature(view.id, views).map((l) => l.featureId);
	const rows: Array<{ label: string; body: ReactNode }> = [];
	const prose = (label: string, body: string) => body && rows.push({ label, body: <p>{text(body)}</p> });
	if (!whyShown && view.why !== view.summary) prose(t("specs.feature.why"), view.why);
	prose(t("specs.feature.scope"), view.scope);
	prose(t("specs.detail.notInFeature"), view.notInFeature);
	for (const fold of view.folds) prose(fold.heading ?? t("specs.feature.notes"), fold.body);
	if (worksWith.length > 0) {
		rows.push({
			label: t("specs.around.worksWith"),
			body: worksWith.map((id) => (
				<Pressable key={id} className="sp-link" onClick={() => onOpen(id)}>
					{views.get(id)!.title}
				</Pressable>
			)),
		});
	}
	if (entry.linkedPlans?.length) {
		rows.push({
			label: t("specs.links.plans"),
			body: entry.linkedPlans.map((plan) => (
				<Pressable key={plan.planId} className="sp-link" onClick={() => onOpenPlan?.(plan.planId)}>
					{plan.title} {`${plan.done}/${plan.total}`}
				</Pressable>
			)),
		});
	}
	if (entry.pendingIn?.length) rows.push({ label: t("specs.links.pendingIn"), body: entry.pendingIn.map((p) => <span key={p.planId}>{p.planTitle}</span>) });
	if (entry.unknownLinks?.length) rows.push({ label: "", body: <p>{t("specs.links.unknownWarning", { ids: entry.unknownLinks.join(", ") })}</p> });
	return rows.length === 0 ? null : (
		<dl className="sp-around" data-testid="specs-around">
			{rows.map((row, i) => (
				<div key={i}>
					<dt>{row.label}</dt>
					<dd>{row.body}</dd>
				</div>
			))}
		</dl>
	);
}

function SpecHistory({ projectId, view }: { projectId: string; view: SpecFeatureView }) {
	const { t } = useTranslation();
	const versions = useSpecHistory(projectId, view.path).data ?? [];
	return (
		<section className="sp-sec" data-testid="specs-history">
			<h3>{t("specs.action.history")}</h3>
			{versions.length === 0 ? <p className="sp-none">{t("specs.history.none")}</p> : null}
			{versions.map((v) => (
				<div key={v.version} className="sp-version">
					<span>{v.summary}</span>
					<span className="sp-muted">
						{v.author || t("specs.history.you")}, {formatTimeCompact(v.createdAt, { longUnits: true })}
					</span>
				</div>
			))}
		</section>
	);
}
