// Fork addition (Specs): one feature, read top to bottom: what it is, how it runs, then its rules.
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { SpecFlowNode } from "../../lib/specs/spec-flow";
import { NO_SELECTION, upperFirst, type SpecFeatureView, type SpecReading, type SpecRuleView, type SpecSelection } from "../../lib/specs/spec-view";
import { AlertTriangle } from "../app-icons";
import { MermaidBlock } from "../chat/MermaidBlock";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { SpecFlowView, SpecPartTiles } from "./SpecFlowView";
import { GapMark, RecheckBanner, SpecStatusLabel } from "./SpecStatus";
import { SpecText, type OpenSpec } from "./SpecText";

export function SpecFeature({
	view,
	views,
	selection,
	reading,
	scrollTo,
	tracksTests,
	actions,
	editor,
	side,
	dismissing,
	onSelect,
	onOpen,
	onDismissRecheck,
}: {
	view: SpecFeatureView;
	views: ReadonlyMap<string, SpecFeatureView>;
	selection: SpecSelection;
	reading: SpecReading;
	/** The rule to bring into view. A new object asks again. */
	scrollTo: { featureId: string; ruleId: string } | null;
	tracksTests: boolean;
	actions: ReactNode;
	editor: ReactNode;
	side: ReactNode;
	dismissing: boolean;
	onSelect: (next: SpecSelection) => void;
	onOpen: OpenSpec;
	onDismissRecheck: (ruleId?: string) => void;
}) {
	const { t } = useTranslation();
	const pageRef = useRef<HTMLDivElement | null>(null);
	useEffect(() => {
		const page = pageRef.current;
		if (!page) return;
		if (scrollTo?.featureId === view.id) page.querySelector(`[data-rule="${scrollTo.ruleId}"]`)?.scrollIntoView({ block: "center" });
		else page.scrollTop = 0;
	}, [view.id, scrollTo]);

	const { focused, groups } = reading;
	const stepId = selection.focus?.kind === "step" ? selection.focus.id : null;
	const partId = selection.focus?.kind === "part" ? selection.focus.id : null;
	const text = (value: string) => <SpecText text={value} view={view} views={views} onOpen={onOpen} />;

	const pickStep = (node: SpecFlowNode) => {
		if (stepId === node.id) onSelect(NO_SELECTION);
		else onSelect({ ruleId: node.rules.find((id) => view.rules.some((r) => r.id === id)) ?? null, focus: { kind: "step", id: node.id } });
	};
	const showAll = focused ? (
		<Pressable className="sp-link" data-testid="spec-show-all" onClick={() => onSelect(NO_SELECTION)}>
			{t("specs.reader.showAll")}
		</Pressable>
	) : null;

	const facts = [
		t("specs.count.rules", { count: view.rules.length }),
		...(view.gapCount > 0 ? [t("specs.count.gaps", { count: view.gapCount })] : []),
		...(tracksTests && view.rules.length > 0 ? [t("specs.count.tested", { count: view.testedCount })] : []),
	];
	const folds = [
		{ heading: t("specs.feature.why"), body: view.why },
		{ heading: t("specs.feature.scope"), body: view.scope },
		{ heading: t("specs.detail.notInFeature"), body: view.notInFeature },
		...view.folds.map((f) => ({ heading: f.heading ?? t("specs.feature.notes"), body: f.body })),
	].filter((f) => f.body);

	return (
		<div ref={pageRef} className="sp-page" data-testid="specs-doc-pane">
			<BridgePanel className="sp-panel">
				<header className="sp-head">
					<div className="sp-head-row">
						<h2>{view.title}</h2>
						<span className="sp-chip">
							<SpecStatusLabel status={view.status} />
						</span>
						<span className="sp-actions">{actions}</span>
					</div>
					{view.summary ? <p className="sp-summary">{text(view.summary)}</p> : null}
					<p className="sp-mono sp-facts">{facts.join(" · ")}</p>
					{view.entry.recheckReason ? (
						<RecheckBanner reason={view.entry.recheckReason} dismissing={dismissing} onDismiss={() => onDismissRecheck()} />
					) : null}
					{folds.length > 0 ? (
						<div className="sp-folds">
							{folds.map((fold, i) => (
								<details key={`${view.id}-${i}`}>
									<summary>{fold.heading}</summary>
									<p>{text(fold.body)}</p>
								</details>
							))}
						</div>
					) : null}
				</header>
				{editor ? null : view.flow ? (
					<SpecFlowView flow={view.flow} view={view} stepId={stepId} ruleId={selection.ruleId} onStep={pickStep} />
				) : view.flowSource ? (
					<div className="sp-flow">
						<MermaidBlock code={view.flowSource} />
					</div>
				) : view.hasOutline ? (
					<SpecPartTiles
						view={view}
						partId={partId}
						onPart={(id) => onSelect(partId === id ? NO_SELECTION : { ruleId: null, focus: { kind: "part", id } })}
					/>
				) : null}
			</BridgePanel>

			<div className="sp-two">
				<BridgePanel className="sp-panel">
					{editor ? (
						<div className="sp-editor" data-testid="specs-editor-wrap">
							{editor}
						</div>
					) : (
						<>
							{groups.map((group) => (
								<section key={group.id}>
									{group.name || view.hasOutline || focused ? (
										<div className="sp-sec">
											<h3>{group.name ?? t("specs.tree.otherRules")}</h3>
											{showAll}
										</div>
									) : null}
									{group.rules.map((rule) => (
										<RuleRow
											key={rule.id}
											rule={rule}
											open={selection.ruleId === rule.id}
											untested={tracksTests && !rule.tested}
											dismissing={dismissing}
											text={text}
											onToggle={() => onSelect({ ...selection, ruleId: selection.ruleId === rule.id ? null : rule.id })}
											onDismissRecheck={() => onDismissRecheck(rule.id)}
										/>
									))}
								</section>
							))}
							{groups.length === 0 ? (
								<div className="sp-none">
									<p>{view.rules.length === 0 ? t("specs.detail.noRequirements") : t("specs.reader.noMatch")}</p>
									{showAll}
								</div>
							) : null}
						</>
					)}
				</BridgePanel>
				{side}
			</div>
		</div>
	);
}

function RuleRow({
	rule,
	open,
	untested,
	dismissing,
	text,
	onToggle,
	onDismissRecheck,
}: {
	rule: SpecRuleView;
	open: boolean;
	untested: boolean;
	dismissing: boolean;
	text: (value: string) => ReactNode;
	onToggle: () => void;
	onDismissRecheck: () => void;
}) {
	const { t } = useTranslation();
	return (
		<div className="sp-rule" data-on={open} data-rule={rule.id} data-testid={`specs-req-${rule.id}`}>
			<Pressable className="sp-rule-row" aria-expanded={open} onClick={onToggle}>
				<span className="sp-rule-title">{rule.title}</span>
				{rule.recheck ? (
					<span className="sp-tag sp-tag-warn">
						<AlertTriangle className="size-icon-xs" aria-hidden="true" />
						{t("specs.status.recheck")}
					</span>
				) : null}
				{rule.gap ? (
					<span className="sp-tag">
						<GapMark />
						{t("specs.rule.gap")}
					</span>
				) : null}
				{untested ? <span className="sp-tag">{t("specs.rule.noTest")}</span> : null}
			</Pressable>
			{open ? (
				<div className="sp-rule-body">
					{rule.body ? <p>{text(rule.body)}</p> : null}
					{rule.gap ? (
						<div className="sp-gap">
							<b>{rule.gapKind ? t("specs.rule.gapKind", { kind: upperFirst(rule.gapKind.toLowerCase()) }) : t("specs.rule.gap")}</b>
							{text(upperFirst(rule.gap))}
						</div>
					) : null}
					{rule.testNote ? (
						<p className="sp-note">
							{t("specs.rule.notCovered")} {text(rule.testNote)}
						</p>
					) : null}
					{!rule.body && !rule.gap && !rule.testNote ? <p>{rule.title}</p> : null}
					{rule.proof ? <p className="sp-note">{t("specs.rule.checkedBy", { proof: rule.proof })}</p> : null}
					{rule.recheck ? (
						<Button
							type="button"
							variant="secondary"
							size="sm"
							className="mt-3"
							disabled={dismissing}
							data-testid={`specs-dismiss-req-recheck-${rule.id}`}
							onClick={onDismissRecheck}
						>
							{t("specs.recheck.dismiss")}
						</Button>
					) : null}
				</div>
			) : null}
		</div>
	);
}
