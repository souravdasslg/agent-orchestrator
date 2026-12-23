// Fork addition (Specs): places areas on the Specs map in up to three columns; the middle one holds two cards side by side.
import { upperFirst, type SpecFeatureView } from "./spec-view";

export interface SpecMapArea {
	area: string;
	views: SpecFeatureView[];
}

export interface SpecMapColumn {
	areas: SpecMapArea[];
	cardsPerRow: number;
}

const CARDS_PER_ROW = [1, 2, 1];
const HEADING = 50;
const CARD = 80;

const byNumber = (a: SpecFeatureView, b: SpecFeatureView) => a.id.localeCompare(b.id, "en", { numeric: true });

export function areaLabel(area: string): string {
	return upperFirst(area.replace(/[-_]+/g, " ").trim()) || area;
}

export function groupByArea(views: readonly SpecFeatureView[]): SpecMapArea[] {
	const areas = new Map<string, SpecFeatureView[]>();
	for (const view of [...views].sort(byNumber)) {
		const known = areas.get(view.area);
		if (known) known.push(view);
		else areas.set(view.area, [view]);
	}
	return [...areas].map(([area, list]) => ({ area, views: list })).sort((a, b) => a.area.localeCompare(b.area));
}

export function mapColumns(views: readonly SpecFeatureView[]): SpecMapColumn[] {
	const areas = groupByArea(views).sort((a, b) => byNumber(a.views[0]!, b.views[0]!));
	const height = (a: SpecMapArea, cardsPerRow: number) => HEADING + CARD * Math.ceil(a.views.length / cardsPerRow);
	const columns = areas.slice(0, CARDS_PER_ROW.length).map((a, i) => ({
		areas: [a],
		cardsPerRow: CARDS_PER_ROW[i]!,
		height: height(a, CARDS_PER_ROW[i]!),
	}));
	const rest = areas.slice(columns.length).sort((a, b) => b.views.length - a.views.length || a.area.localeCompare(b.area));
	for (const area of rest) {
		const after = (c: (typeof columns)[number]) => c.height + height(area, c.cardsPerRow);
		const best = columns.reduce((a, b) => (after(b) <= after(a) ? b : a));
		best.height = after(best);
		best.areas.push(area);
	}
	return columns;
}

interface MapBox {
	left: number;
	right: number;
	y: number;
}

export function mapLinkPath(from: MapBox, to: MapBox): string {
	const [x1, x2, bend1, bend2] =
		to.left > from.right
			? [from.right, to.left, 40, -40]
			: to.right < from.left
				? [from.left, to.right, -40, 40]
				: [from.right, to.right, 30, 30];
	return `M${x1} ${from.y}C${x1 + bend1} ${from.y} ${x2 + bend2} ${to.y} ${x2} ${to.y}`;
}
