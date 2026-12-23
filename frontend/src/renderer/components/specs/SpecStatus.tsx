// Fork addition (Specs): the marks a spec can carry: its status, a needed recheck and a known gap.
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "../app-icons";
import { Button } from "../ui/button";

const LABELS = {
	idea: "specs.status.idea",
	planned: "specs.status.planned",
	building: "specs.status.building",
	shipped: "specs.status.shipped",
	changed: "specs.status.changed",
	retired: "specs.status.retired",
} as const;

export function SpecStatusDot({ status }: { status: string }) {
	return <span className="sp-dot" data-status={status} aria-hidden="true" />;
}

export function SpecStatusLabel({ status }: { status: string }) {
	const { t } = useTranslation();
	return (
		<>
			<SpecStatusDot status={status} />
			{status in LABELS ? t(LABELS[status as keyof typeof LABELS]) : status}
		</>
	);
}

export function GapMark({ label }: { label?: string }) {
	return label ? <span className="sp-gapm" role="img" aria-label={label} title={label} /> : <span className="sp-gapm" aria-hidden="true" />;
}

export function RecheckDot() {
	const { t } = useTranslation();
	const label = t("specs.status.recheck");
	return <span className="sp-dot" data-status="recheck" role="img" aria-label={label} title={label} />;
}

const NAMED_CHANGES = 3;

export function RecheckBanner({ changed, dismissing, onDismiss }: { changed: readonly string[]; dismissing: boolean; onDismiss: () => void }) {
	const { t } = useTranslation();
	return (
		<div className="sp-recheck" data-testid="spec-recheck-card">
			<AlertTriangle className="size-icon-sm" aria-hidden="true" />
			<span>{t("specs.recheck.banner", { what: changed.slice(0, NAMED_CHANGES).join(", ") + (changed.length > NAMED_CHANGES ? ` +${changed.length - NAMED_CHANGES}` : "") })}</span>
			<Button type="button" variant="secondary" size="sm" disabled={dismissing} data-testid="spec-dismiss-recheck" onClick={onDismiss}>
				{t("specs.recheck.dismiss")}
			</Button>
		</div>
	);
}
