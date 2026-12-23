// Fork addition (Specs): what belongs to the shown rules: code, tests, other features, plans, and the stable reference.
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { aoBridge } from "../../lib/bridge";
import { mapBridge } from "../../lib/map/map-window";
import { filesByUse, linksForFeature, type SpecFeatureView, type SpecRuleView } from "../../lib/specs/spec-view";
import { formatTimeCompact } from "../../lib/format-time";
import { useSpecHistory } from "../../lib/specs/specs-client";
import { BridgePanel } from "../fork/BridgePanel";
import { Pressable } from "../ui/pressable";
import type { OpenSpec } from "./SpecText";

const FILES_SHOWN = 5;

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
	return (
		<section>
			<h4>
				{title} {count === undefined ? null : <span className="sp-mono">{count}</span>}
			</h4>
			{children}
		</section>
	);
}

export function SpecRelated({
	projectId,
	view,
	views,
	rule,
	shown,
	onOpen,
	onOpenPlan,
}: {
	projectId: string;
	view: SpecFeatureView;
	views: ReadonlyMap<string, SpecFeatureView>;
	rule: SpecRuleView | null;
	shown: readonly SpecRuleView[];
	onOpen: OpenSpec;
	onOpenPlan?: (planId: string) => void;
}) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const reference = rule ? `${view.id} ${rule.id}` : view.id;
	useEffect(() => {
		setCopied(false);
		setFailed(null);
	}, [reference]);

	const scope = rule ? [rule] : shown;
	const files = filesByUse(scope);
	const mentions = [...new Set(scope.flatMap((r) => r.refs))];
	const mentionedBy = rule ? [] : linksForFeature(view.id, views).filter((l) => l.in.length > 0).map((l) => l.featureId);
	const { entry } = view;

	const openFile = (filePath: string) => {
		setFailed(null);
		const bridge = mapBridge();
		if (!bridge) return setFailed(filePath);
		void bridge.openFile({ projectId, filePath }).catch(() => setFailed(filePath));
	};

	const fileSection = (title: string, list: typeof files) =>
		list.length === 0 ? null : (
			<Section title={title} count={list.length}>
				{(rule ? list : list.slice(0, FILES_SHOWN)).map(({ path }) => {
					const cut = path.lastIndexOf("/");
					return (
						<Pressable key={path} className="sp-file" title={t("specs.related.openFile", { path })} onClick={() => openFile(path)}>
							<b>{path.slice(cut + 1)}</b>
							{cut > 0 ? <i>{path.slice(0, cut)}</i> : null}
							{failed === path ? <span role="alert">{t("specs.related.openFailed")}</span> : null}
						</Pressable>
					);
				})}
				{!rule && list.length > FILES_SHOWN ? <p className="sp-more">{t("specs.related.more", { count: list.length - FILES_SHOWN })}</p> : null}
			</Section>
		);

	const featureSection = (title: string, ids: readonly string[]) => {
		const known = ids.flatMap((id) => views.get(id) ?? []);
		return known.length === 0 ? null : (
			<Section title={title}>
				{known.map((feature) => (
					<Pressable key={feature.id} className="sp-rel-row sp-link" onClick={() => onOpen(feature.id)}>
						{feature.title}
					</Pressable>
				))}
			</Section>
		);
	};

	return (
		<BridgePanel className="sp-panel sp-related" faceClassName="sp-related-face" data-testid="specs-side-rail">
			<div className="sp-mono">{rule ? t("specs.related.rule") : t("specs.related.shown")}</div>
			{fileSection(t("specs.related.code"), files.filter((f) => !f.test))}
			{fileSection(t("specs.related.tests"), files.filter((f) => f.test))}
			{featureSection(t("specs.related.mentions"), mentions)}
			{featureSection(t("specs.related.mentionedBy"), mentionedBy)}
			{rule ? null : (
				<>
					{featureSection(t("specs.links.partOf"), entry.partOf ? [entry.partOf] : [])}
					{featureSection(t("specs.links.needs"), entry.needs)}
					{featureSection(t("specs.links.replaces"), entry.replaces)}
					{entry.linkedPlans?.length ? (
						<Section title={t("specs.links.plans")}>
							{entry.linkedPlans.map((plan) => (
								<Pressable key={plan.planId} className="sp-rel-row" onClick={() => onOpenPlan?.(plan.planId)}>
									<span className="sp-link">{plan.title}</span> <span className="sp-mono">{`${plan.done}/${plan.total}`}</span>
								</Pressable>
							))}
						</Section>
					) : null}
					{entry.pendingIn?.length ? (
						<Section title={t("specs.links.pendingIn")}>
							{entry.pendingIn.map((pending) => (
								<p key={pending.planId} className="sp-rel-row">
									{pending.planTitle}
								</p>
							))}
						</Section>
					) : null}
					{entry.unknownLinks?.length ? <p className="sp-more">{t("specs.links.unknownWarning", { ids: entry.unknownLinks.join(", ") })}</p> : null}
				</>
			)}
			<Section title={t("specs.related.reference")}>
				<Pressable
					className="sp-mono sp-ref"
					title={t("specs.related.copy")}
					data-testid="spec-reference"
					onClick={() => {
						void aoBridge.clipboard.writeText(reference).then(() => setCopied(true), () => undefined);
					}}
				>
					{reference} · {copied ? t("specs.related.copied") : t("specs.related.copy")}
				</Pressable>
			</Section>
		</BridgePanel>
	);
}

export function SpecHistory({ projectId, view }: { projectId: string; view: SpecFeatureView }) {
	const { t } = useTranslation();
	const versions = useSpecHistory(projectId, view.path).data ?? [];
	return (
		<BridgePanel className="sp-panel sp-related" faceClassName="sp-related-face" data-testid="specs-history">
			<div className="sp-mono">{t("specs.history.title", { title: view.title })}</div>
			{versions.length === 0 ? <p className="sp-more">{t("specs.history.none")}</p> : null}
			{versions.map((v) => (
				<div key={v.version} className="sp-version">
					<b>{v.summary}</b>
					<span className="sp-mono">
						v{v.version} · {v.author || t("specs.history.you")} · {formatTimeCompact(v.createdAt, { longUnits: true })}
					</span>
				</div>
			))}
		</BridgePanel>
	);
}
