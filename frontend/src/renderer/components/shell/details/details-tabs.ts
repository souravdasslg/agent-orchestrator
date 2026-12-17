import type { InspectorPanel, InspectorTab, InspectorView } from "@aoagents/product-ui";
import { inspectorViewKind } from "@aoagents/product-ui";
import type { TFunction } from "i18next";
import type { SessionPRSummary } from "../../../hooks/useSessionScmSummary";
import type { MessageKey } from "../../../i18n";
import { listedChecks } from "../../PRCardDetails";

export const DETAILS_PRIMARY_PANELS: readonly InspectorPanel[] = [
	"summary",
	"files",
	"checks",
	"reviews",
	"browser",
	"pr",
	"plan",
];

export const DETAILS_CREW_PRIMARY_PANELS: readonly InspectorPanel[] = [
	"crew",
	"plan",
	"summary",
	"files",
	"checks",
	"reviews",
	"browser",
	"pr",
];

export const DETAILS_SECONDARY_PANELS: ReadonlySet<InspectorPanel> = new Set([
	"device",
	"computerUse",
	"sideChat",
	"subagents",
	"artifacts",
	"canvas",
	"task",
	"pullRequests",
]);

const DETAILS_TAB_LABEL_KEYS: Partial<Record<InspectorPanel, MessageKey>> = {
	summary: "shell.details.tabs.summary",
	files: "shell.details.tabs.files",
	checks: "shell.details.tabs.checks",
	reviews: "shell.details.tabs.reviews",
	browser: "shell.details.tabs.browser",
	pr: "shell.details.tabs.pullRequest",
	plan: "shell.details.tabs.plan",
	crew: "shell.details.tabs.crew",
};

export function detailsPanelLabel(panel: InspectorPanel, fallbackLabel: string, t: TFunction): string {
	const key = DETAILS_TAB_LABEL_KEYS[panel];
	return key ? t(key) : fallbackLabel;
}

export function prHasFailingChecks(pr: SessionPRSummary | undefined): boolean {
	if (!pr) return false;
	if (pr.ci.state === "failing") return true;
	const { checks } = listedChecks(pr);
	return checks.some((check) => check.status === "failed");
}

export function hasAnyFailingChecks(prs: readonly SessionPRSummary[]): boolean {
	return prs.some((pr) => prHasFailingChecks(pr));
}

export interface DetailsTabItem {
	id: InspectorView;
	kind: InspectorPanel;
	label: string;
	badge?: boolean;
	failingDot?: boolean;
	closable?: boolean;
}

export interface BuildDetailsTabsOptions {
	availablePanels: readonly { id: InspectorPanel; fallbackLabel: string }[];
	openTabIds: readonly InspectorView[];
	activeView: InspectorView;
	primaryPRView?: InspectorView;
	hasCrew: boolean;
	hasFailingChecks: boolean;
	badges: Partial<Record<InspectorPanel, boolean>>;
	t: TFunction;
}

export function buildDetailsTabs({
	availablePanels,
	openTabIds,
	activeView,
	primaryPRView,
	hasCrew,
	hasFailingChecks,
	badges,
	t,
}: BuildDetailsTabsOptions): DetailsTabItem[] {
	const availableMap = new Map(availablePanels.map((panel) => [panel.id, panel.fallbackLabel]));
	const order = hasCrew ? DETAILS_CREW_PRIMARY_PANELS : DETAILS_PRIMARY_PANELS;
	const tabs: DetailsTabItem[] = [];
	const seen = new Set<InspectorView>();

	for (const panel of order) {
		if (panel === "pr") {
			if (!primaryPRView || !availableMap.has("pr")) continue;
			const prId = inspectorViewKind(activeView) === "pr" ? activeView : primaryPRView;
			if (seen.has(prId)) continue;
			seen.add(prId);
			tabs.push({
				id: prId,
				kind: "pr",
				label: detailsPanelLabel("pr", availableMap.get("pr") ?? "", t),
			});
			continue;
		}
		if (!availableMap.has(panel)) continue;
		seen.add(panel);
		tabs.push({
			id: panel,
			kind: panel,
			label: detailsPanelLabel(panel, availableMap.get(panel) ?? "", t),
			badge: Boolean(badges[panel]),
			failingDot: panel === "checks" && hasFailingChecks,
		});
	}

	const openSecondary = new Set<InspectorView>([...openTabIds, activeView]);
	for (const id of openSecondary) {
		if (seen.has(id)) continue;
		const kind = inspectorViewKind(id);
		if (kind === "pr" || !DETAILS_SECONDARY_PANELS.has(kind)) continue;
		const fallback = availableMap.get(kind);
		if (fallback === undefined) continue;
		seen.add(id);
		tabs.push({
			id,
			kind,
			label: detailsPanelLabel(kind, fallback, t),
			badge: Boolean(badges[kind]),
			closable: true,
		});
	}

	return tabs;
}

export function toInspectorTabs(items: readonly DetailsTabItem[], upstreamTabs: readonly InspectorTab[]): InspectorTab[] {
	const icons = new Map(upstreamTabs.map((tab) => [inspectorViewKind(tab.id), tab.icon]));
	return items.map((item) => ({
		id: item.id,
		label: item.label,
		displayLabel: item.label,
		icon: icons.get(item.kind) ?? null,
		badge: item.badge,
		closable: item.closable,
		statusDotClassName: item.failingDot ? "bg-error" : undefined,
	}));
}

export const DETAILS_DEFAULT_VISIBLE_TABS = 6;
export const DETAILS_CREW_DEFAULT_VISIBLE_TABS = 5;

export function partitionDetailsTabs(
	tabs: readonly DetailsTabItem[],
	activeView: InspectorView,
	maxVisible: number,
): { visible: DetailsTabItem[]; overflow: DetailsTabItem[] } {
	if (maxVisible <= 0 || tabs.length <= maxVisible) {
		return { visible: [...tabs], overflow: [] };
	}

	const visible = tabs.slice(0, maxVisible);
	const overflow = tabs.slice(maxVisible);
	const activeOverflowIndex = overflow.findIndex((tab) => tab.id === activeView);
	if (activeOverflowIndex !== -1 && visible.length > 0) {
		const promoted = overflow[activeOverflowIndex]!;
		const demoted = visible[visible.length - 1]!;
		visible[visible.length - 1] = promoted;
		overflow.splice(activeOverflowIndex, 1);
		overflow.unshift(demoted);
	}
	return { visible, overflow };
}
