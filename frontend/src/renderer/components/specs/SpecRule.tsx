// Fork addition (Specs): one rule: a plain sentence, and on request the exact rule with its exceptions, gaps, code and tests.
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { aoBridge } from "../../lib/bridge";
import { mapBridge } from "../../lib/map/map-window";
import { upperFirst, type SpecRuleView } from "../../lib/specs/spec-view";
import { AlertTriangle, ChevronRight } from "../app-icons";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";

export function CopyReference({ reference, children }: { reference: string; children: ReactNode }) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	return (
		<Pressable
			className="sp-ref"
			title={copied ? t("specs.related.copied") : t("specs.rule.copy", { reference })}
			data-testid="spec-reference"
			onMouseLeave={() => setCopied(false)}
			onClick={() => void aoBridge.clipboard.writeText(reference).then(() => setCopied(true), () => undefined)}
		>
			{copied ? t("specs.related.copied") : children}
		</Pressable>
	);
}

function RuleFiles({ projectId, rule }: { projectId: string; rule: SpecRuleView }) {
	const { t } = useTranslation();
	const [failed, setFailed] = useState<string | null>(null);
	const open = (filePath: string) => {
		setFailed(null);
		const bridge = mapBridge();
		if (!bridge) return setFailed(filePath);
		void bridge.openFile({ projectId, filePath }).catch(() => setFailed(filePath));
	};
	return (
		<>
			{rule.files.map(({ path }) => (
				<Pressable key={path} className="sp-ref" title={t("specs.related.openFile", { path })} onClick={() => open(path)}>
					{path.slice(path.lastIndexOf("/") + 1)}
				</Pressable>
			))}
			{failed ? <span role="alert">{t("specs.related.openFailed")}</span> : null}
		</>
	);
}

export function SpecRule({
	projectId,
	featureId,
	rule,
	open,
	tracksTests,
	recheck,
	dismissing,
	text,
	onToggle,
	onStillRight,
}: {
	projectId: string;
	featureId: string;
	rule: SpecRuleView;
	open: boolean;
	tracksTests: boolean;
	recheck: string;
	dismissing: boolean;
	text: (value: string) => ReactNode;
	onToggle: () => void;
	onStillRight: () => void;
}) {
	const { t } = useTranslation();
	// The rest of a rule whose first sentence is already its title.
	const rest = rule.body.startsWith(rule.title) ? rule.body.slice(rule.title.length).replace(/^[\s.;:]+/, "") : rule.body;
	return (
		<div className="sp-rule" data-on={open} data-rule={rule.id} data-testid={`specs-req-${rule.id}`}>
			<Pressable className="sp-rule-row" aria-expanded={open} onClick={onToggle}>
				<span>
					{rule.title}
					{rule.gap ? <mark>{t("specs.rule.notRight")}</mark> : null}
					{recheck ? (
						<mark>
							<AlertTriangle className="size-icon-xs" aria-hidden="true" />
							{t("specs.status.recheck")}
						</mark>
					) : null}
				</span>
				<ChevronRight className="size-icon-xs" aria-hidden="true" />
			</Pressable>
			{open ? (
				<div className="sp-rule-more">
					{rest ? <p>{text(upperFirst(rest))}</p> : null}
					{rule.exceptions.length > 0 ? (
						<dl>
							{rule.exceptions.map((e, i) => (
								<div key={i}>
									<dt>{e.when || t("specs.rule.but")}</dt>
									<dd>{text(upperFirst(e.then))}</dd>
								</div>
							))}
						</dl>
					) : null}
					{rule.gap ? (
						<p className="sp-gap">
							<b>{rule.gapKind ? t("specs.rule.gapKind", { kind: upperFirst(rule.gapKind.toLowerCase()) }) : t("specs.rule.gap")}</b> {text(upperFirst(rule.gap))}
						</p>
					) : null}
					{rule.testNote ? (
						<p className="sp-muted">
							{t("specs.rule.notCovered")} {text(rule.testNote)}
						</p>
					) : null}
					{rule.proof ? <p className="sp-muted">{t("specs.rule.checkedBy", { proof: rule.proof })}</p> : null}
					<div className="sp-src">
						<CopyReference reference={`${featureId} ${rule.id}`}>{rule.id}</CopyReference>
						<RuleFiles projectId={projectId} rule={rule} />
						{tracksTests && !rule.tested ? <span>{t("specs.rule.noTest")}</span> : null}
					</div>
					{recheck && recheck !== rule.id ? <p className="sp-muted">{t("specs.recheck.changed", { what: recheck })}</p> : null}
					{recheck ? (
						<Button type="button" variant="secondary" size="sm" className="w-fit" disabled={dismissing} data-testid={`specs-dismiss-req-recheck-${rule.id}`} onClick={onStillRight}>
							{t("specs.recheck.dismiss")}
						</Button>
					) : null}
				</div>
			) : null}
		</div>
	);
}
