// Fork addition (Specs): turns a parsed spec into what the Specs tab shows (rules split into text, gap and files; parts; flow; links between features).
import { mermaidSource, parseSpecFlow, type SpecFlow } from "./spec-flow";
import type { SpecDoc, SpecTreeEntry } from "./specs-types";

interface SpecRuleFile {
	path: string;
	test: boolean;
}

export interface SpecRuleParts {
	body: string;
	/** Cases in which the rule is different. */
	exceptions: Array<{ when: string; then: string }>;
	gap: string;
	gapKind: string;
	testNote: string;
	files: SpecRuleFile[];
}

export interface SpecRuleView extends SpecRuleParts {
	id: string;
	/** The rule in one plain sentence, never cut off. */
	title: string;
	refs: string[];
	/** What changed since this rule was right, or nothing. */
	recheck: string;
	tested: boolean;
	proof: string;
}

export interface SpecPart {
	id: string;
	/** Null for the rules the outline does not place. */
	name: string | null;
	/** What stands after the colon of a heading. A part with one is a step on the line at the top. */
	caption: string;
	rules: SpecRuleView[];
}

interface SpecFold {
	/** Null for text that stands above the first heading. */
	heading: string | null;
	body: string;
}

export interface SpecFeatureView {
	id: string;
	path: string;
	title: string;
	area: string;
	status: string;
	summary: string;
	why: string;
	scope: string;
	notInFeature: string;
	folds: SpecFold[];
	rules: SpecRuleView[];
	gapCount: number;
	testedCount: number;
	/** Everything that changed since this feature was right. */
	recheck: string[];
	parts: SpecPart[];
	hasOutline: boolean;
	flow: SpecFlow | null;
	/** Flow text the simple reader could not lay out; drawn by the generic diagram block instead. */
	flowSource: string | null;
	entry: SpecTreeEntry;
}

const FILE_TAIL = /\s*((?:`[^`]+`(?:,\s*|\s+)?)+)\.?\s*$/;
const FILE_PATH = /^(?!-)(?:[^\s`]*\/[^\s`]+|[^\s`/]+\.[A-Za-z][A-Za-z0-9]{0,9})$/;
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|_test\.|\.(?:test|spec)\.|(?:^|\/)test_[^/]+\.py$/;
const CODE_ONLY = /(?:^|\s)Code-only(?:[:.,;]([\s\S]*))?$/;
const KNOWN_GAP = /(?:^|\s)Known gaps?(?:\s*\(([^)]*)\)\s*:|,\s*([^:.]{1,40}):|:|(?=\s(?:in|on)\s))\s*/;
const REFERENCE = /`([^`]+)`|(?<![\w-])(F-\d+)(?: (R-\d+))?(?![\w-])|(?<![\w-])(R-\d+)(?![\w-])/g;
const LONG_SENTENCE = 180;
const LEAST_LEFT = 40;
const LABEL_LIMIT = 64;
const WORDS_PER_MINUTE = 230;

export const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function splitFileTail(text: string): { text: string; files: SpecRuleFile[] } {
	const tail = FILE_TAIL.exec(text);
	if (!tail) return { text, files: [] };
	const paths = [...tail[1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
	if (!paths.every((p) => FILE_PATH.test(p))) return { text, files: [] };
	return {
		text: text.slice(0, tail.index).trim(),
		files: [...new Set(paths)].map((path) => ({ path, test: TEST_PATH.test(path) })),
	};
}

export function splitRuleText(raw: string): SpecRuleParts {
	const tail = splitFileTail(raw.trim());
	let body = tail.text;
	let testNote = "";
	const codeOnly = CODE_ONLY.exec(body);
	if (codeOnly) {
		testNote = (codeOnly[1] ?? "").trim();
		body = body.slice(0, codeOnly.index).trim();
	}
	let gap = "";
	let gapKind = "";
	const known = KNOWN_GAP.exec(body);
	if (known) {
		const rest = body.slice(known.index + known[0].length).trim();
		if (rest) {
			gap = rest;
			gapKind = (known[1] ?? known[2] ?? "").trim();
			body = body.slice(0, known.index).trim();
		}
	}
	const lines = body.split("\n");
	const cases = lines.filter((line, i) => i > 0 && /^\s*-\s/.test(line));
	const exceptions = cases.map((line) => {
		const text = line.replace(/^\s*-\s+/, "").trim();
		const colon = text.indexOf(": ");
		return colon > 0 ? { when: text.slice(0, colon), then: text.slice(colon + 2) } : { when: "", then: text };
	});
	return { body: lines.filter((line) => !cases.includes(line)).join("\n").trim(), exceptions, gap, gapKind, testNote, files: tail.files };
}

const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|approx|no|incl)\.$/i;
const CITATION =
	/\s*\((?:[FRD]-\d+[^()]*|[^()]*\b[\w/-]+\.(?:md|dart|go|py|rb|rs|kt|swift|java|[jt]sx?|json|ya?ml)\b[^()]*|(?:GET|POST|PUT|PATCH|DELETE) [^()]*)\)/g;

/** Where a text could end: after a mark that is not inside brackets or quotes. */
function breaks(text: string, marks: string): number[] {
	const out: number[] = [];
	let brackets = 0;
	let quoted = false;
	for (let i = 0; i < text.length; i += 1) {
		const c = text[i]!;
		if (c === "(") brackets += 1;
		else if (c === ")") brackets = Math.max(0, brackets - 1);
		else if (c === '"') quoted = !quoted;
		else if (c === "“") quoted = true;
		else if (c === "”") quoted = false;
		if (i > 0 && !brackets && !quoted && marks.includes(c) && text[i + 1] === " " && !ABBREVIATION.test(text.slice(0, i + 1))) out.push(i + 1);
	}
	return out;
}

/** The first whole sentence of a text. Go's specs.FirstSentence cuts the same way. */
export function firstSentence(source: string): string {
	const text = source.split("\n- ")[0]!.replace(/\s+/g, " ").trim().replace(CITATION, "").replaceAll("`", "");
	let end = breaks(text, ".!?")[0] ?? text.length;
	if (end > LONG_SENTENCE) {
		for (const cut of breaks(text.slice(0, end), ";:")) if (cut >= LEAST_LEFT && cut <= LONG_SENTENCE) end = cut;
	}
	return text.slice(0, end).replace(/[\s.;:]+$/, "");
}

/** A short name for a rule inside running text. */
export function shortLabel(title: string): string {
	const chars = [...title];
	if (chars.length <= LABEL_LIMIT) return title;
	const cut = chars.slice(0, LABEL_LIMIT).join("");
	const space = cut.lastIndexOf(" ");
	return `${(space > LABEL_LIMIT / 3 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, "")}…`;
}

interface SpecOutlinePart {
	name: string;
	rules: Array<{ id: string; title: string }>;
}

function parseSpecOutline(body: string): SpecOutlinePart[] {
	const parts: SpecOutlinePart[] = [];
	const trail: Array<{ indent: number; name: string }> = [];
	const partFor = (name: string) => {
		const found = parts.find((p) => p.name === name);
		if (found) return found;
		const next: SpecOutlinePart = { name, rules: [] };
		parts.push(next);
		return next;
	};
	for (const line of body.split("\n")) {
		const bullet = /^(\s*)[-*]\s+(.+?)\s*$/.exec(line);
		if (!bullet) continue;
		const indent = bullet[1]!.replace(/\t/g, "    ").length;
		while (trail.length > 0 && trail[trail.length - 1]!.indent >= indent) trail.pop();
		const rule = /^(R-\d+)(?:\s+(.+))?$/.exec(bullet[2]!);
		if (rule) {
			partFor(trail.map((t) => t.name).join(" › ")).rules.push({ id: rule[1]!, title: rule[2] ?? "" });
		} else {
			trail.push({ indent, name: bullet[2]! });
			partFor(trail.map((t) => t.name).join(" › "));
		}
	}
	return parts;
}

function sectionReader(doc: SpecDoc | undefined) {
	const rest = [...(doc?.extra_sections ?? [])];
	const take = (heading: string) => {
		const index = rest.findIndex((s) => s.heading.trim().toLowerCase() === heading);
		return index < 0 ? "" : rest.splice(index, 1)[0]!.body.trim();
	};
	return { rest, take };
}

const built = new WeakMap<SpecTreeEntry, { doc: SpecDoc | undefined; view: SpecFeatureView }>();

/** The same view for as long as the query cache hands out the same entry and document. */
export function featureView(entry: SpecTreeEntry, doc?: SpecDoc): SpecFeatureView {
	const known = built.get(entry);
	if (known && known.doc === doc) return known.view;
	const view = buildFeatureView(entry, doc);
	built.set(entry, { doc, view });
	return view;
}

export function buildFeatureView(entry: SpecTreeEntry, doc?: SpecDoc): SpecFeatureView {
	const { rest, take } = sectionReader(doc);
	const summary = take("summary");
	const scope = take("scope");
	const outline = parseSpecOutline(take("outline"));
	const flowBody = take("flow");

	const titles = new Map<string, string>();
	for (const part of outline) {
		for (const rule of part.rules) if (!titles.has(rule.id)) titles.set(rule.id, rule.title);
	}
	const states = new Map(entry.requirementStates?.map((s) => [s.requirementId, s]));
	const rules = (doc?.requirements ?? entry.requirements).map((req): SpecRuleView => {
		const parts = splitRuleText(req.text);
		const check = states.get(req.id);
		const checked = check?.state === "checked";
		const refs = [...req.text.matchAll(REFERENCE)].flatMap((m) => (m[2] && m[2] !== entry.featureId ? [m[2]] : []));
		return {
			...parts,
			id: req.id,
			title: upperFirst((titles.get(req.id) || firstSentence(parts.body || parts.gap || parts.testNote)).replace(/\.$/, "")) || req.id,
			refs: [...new Set(refs)],
			recheck: check?.state === "recheck" ? changedThing(check.recheckReason, req.id) : "",
			tested: checked || parts.files.some((f) => f.test),
			proof: checked ? [check.proofStepId, check.proofCommit].filter(Boolean).join(" · ") : "",
		};
	});

	const byId = new Map(rules.map((r) => [r.id, r]));
	const placed = new Set<string>();
	const parts: SpecPart[] = [];
	const loose: SpecRuleView[] = [];
	for (const part of outline) {
		const own = part.rules.flatMap(({ id }) => {
			const rule = byId.get(id);
			if (!rule || placed.has(id)) return [];
			placed.add(id);
			return [rule];
		});
		if (own.length === 0) continue;
		const colon = part.name.includes(" › ") ? -1 : part.name.indexOf(": ");
		if (part.name) {
			parts.push({
				id: `${entry.featureId}/${part.name}`,
				name: colon > 0 ? part.name.slice(0, colon) : part.name,
				caption: colon > 0 ? part.name.slice(colon + 2) : "",
				rules: own,
			});
		}
		else loose.push(...own);
	}
	const hasOutline = parts.length > 0;
	const left = [...loose, ...rules.filter((r) => !placed.has(r.id))];
	if (left.length > 0) parts.push({ id: `${entry.featureId}/`, name: null, caption: "", rules: left });

	const flow = flowBody ? parseSpecFlow(flowBody) : null;
	return {
		id: entry.featureId,
		path: entry.path,
		title: entry.title,
		area: entry.area,
		status: entry.status,
		summary: summary || firstSentence(doc?.why ?? ""),
		why: doc?.why ?? "",
		scope,
		notInFeature: doc?.not_in_feature ?? "",
		folds: [...(doc?.preamble?.trim() ? [{ heading: null, body: doc.preamble.trim() }] : []), ...rest.filter((s) => s.body.trim())],
		rules,
		gapCount: rules.filter((r) => r.gap).length,
		testedCount: rules.filter((r) => r.tested).length,
		recheck: [...new Set([changedThing(entry.recheckReason, ""), ...rules.map((r) => r.recheck)].filter(Boolean))],
		parts,
		hasOutline,
		flow,
		flowSource: flowBody && !flow ? mermaidSource(flowBody) : null,
		entry,
	};
}

/** The daemon says "src/wall.ts changed", or what happened to the rule itself. */
function changedThing(reason: string | undefined, ruleId: string): string {
	if (!reason && !ruleId) return "";
	return /^(.+) changed$/.exec(reason ?? "")?.[1]?.replace(/^requirement text$/, ruleId) ?? (ruleId || (reason ?? ""));
}

export const SPEC_DEPTHS = ["short", "normal", "full"] as const;
export type SpecDepth = (typeof SPEC_DEPTHS)[number];

const wordsIn = (...texts: readonly string[]) => texts.join(" ").split(/\s+/).filter(Boolean).length;

/** How long a feature takes to read, in seconds. */
export function readingTime(view: SpecFeatureView, depth: SpecDepth): number {
	let words = wordsIn(view.summary, ...view.parts.map((p) => `${p.name ?? ""} ${p.caption}`));
	if (depth !== "short") words += wordsIn(...view.rules.map((r) => r.title));
	if (depth === "full") {
		words += wordsIn(...view.rules.flatMap((r) => [r.body, r.gap, ...r.exceptions.map((e) => `${e.when} ${e.then}`)]));
		words += wordsIn(view.why, view.scope, view.notInFeature, ...view.folds.map((f) => f.body));
	}
	return Math.round((60 * words) / WORDS_PER_MINUTE);
}

/** Test coverage only means something once a project's rules name their files or have been checked by a plan. */
export function projectTracksTests(views: readonly SpecFeatureView[]): boolean {
	return views.some((v) => v.rules.some((r) => r.files.length > 0 || r.tested));
}

export const SPEC_FILTERS = {
	gaps: {
		available: (views: readonly SpecFeatureView[]) => views.some((v) => v.gapCount > 0),
		matches: (_view: SpecFeatureView, rule: SpecRuleView) => Boolean(rule.gap),
	},
	noTest: {
		available: projectTracksTests,
		matches: (_view: SpecFeatureView, rule: SpecRuleView) => !rule.tested,
	},
	recheck: {
		available: (views: readonly SpecFeatureView[]) => views.some((v) => v.recheck.length > 0),
		matches: (view: SpecFeatureView, rule: SpecRuleView) => Boolean(rule.recheck || view.entry.recheckReason),
	},
};

export type SpecFilter = keyof typeof SPEC_FILTERS;

export function matchesFilter(view: SpecFeatureView, rule: SpecRuleView, filter: SpecFilter | null): boolean {
	return !filter || SPEC_FILTERS[filter].matches(view, rule);
}

export interface SpecSelection {
	ruleId: string | null;
	focus: { kind: "step" | "part"; id: string } | null;
}

export const NO_SELECTION: SpecSelection = { ruleId: null, focus: null };

export interface SpecReading {
	focused: boolean;
	groups: SpecPart[];
	rules: SpecRuleView[];
}

export function visibleRules(view: SpecFeatureView, { focus }: SpecSelection, filter: SpecFilter | null): SpecReading {
	let focused: SpecPart | undefined;
	if (focus?.kind === "part") focused = view.parts.find((p) => p.id === focus.id);
	else if (focus) {
		const step = view.flow?.lanes.flatMap((l) => l.nodes).find((n) => n.id === focus.id);
		if (step) focused = { id: step.id, name: step.label, caption: "", rules: view.rules.filter((r) => step.rules.includes(r.id)) };
	}
	const groups = (focused ? [focused] : view.parts)
		.map((g) => ({ ...g, rules: g.rules.filter((r) => matchesFilter(view, r, filter)) }))
		.filter((g) => g.rules.length > 0);
	return { focused: Boolean(focused), groups, rules: groups.flatMap((g) => g.rules) };
}

export function filesByUse(rules: readonly SpecRuleView[]): SpecRuleFile[] {
	const uses = new Map<string, SpecRuleFile & { count: number }>();
	for (const file of rules.flatMap((r) => r.files)) {
		const seen = uses.get(file.path);
		if (seen) seen.count += 1;
		else uses.set(file.path, { ...file, count: 1 });
	}
	return [...uses.values()].sort((a, b) => b.count - a.count);
}

export type SpecTextToken =
	| { kind: "text"; text: string }
	| { kind: "code"; text: string }
	| { kind: "link"; featureId: string; ruleId?: string; label: string };

export function tokenizeSpecText(text: string, home: SpecFeatureView, views: ReadonlyMap<string, SpecFeatureView>): SpecTextToken[] {
	const out: SpecTextToken[] = [];
	const push = (value: string) => {
		if (!value) return;
		const last = out[out.length - 1];
		if (last?.kind === "text") last.text += value;
		else out.push({ kind: "text", text: value });
	};
	let at = 0;
	for (const m of text.matchAll(REFERENCE)) {
		push(text.slice(at, m.index));
		at = m.index + m[0].length;
		if (m[1] !== undefined) {
			out.push({ kind: "code", text: m[1] });
			continue;
		}
		const target = m[2] ? views.get(m[2]) : home;
		const ruleId = m[3] ?? m[4];
		const rule = ruleId ? target?.rules.find((r) => r.id === ruleId) : undefined;
		if (!target || (ruleId && !rule)) {
			push(m[0]);
		} else if (!rule) {
			out.push({ kind: "link", featureId: target.id, label: target.title });
		} else {
			out.push({
				kind: "link",
				featureId: target.id,
				ruleId: rule.id,
				label: target.id === home.id ? shortLabel(rule.title) : `${target.title} › ${shortLabel(rule.title)}`,
			});
		}
	}
	push(text.slice(at));
	return out;
}

export interface SpecLink {
	featureId: string;
	/** Rules of the picked feature that mention the other one. */
	out: SpecRuleView[];
	/** Rules of the other feature that mention the picked one. */
	in: SpecRuleView[];
	declared: boolean;
}

function declaredRefs(entry: SpecTreeEntry): string[] {
	return [...entry.needs, ...entry.replaces, ...(entry.partOf ? [entry.partOf] : [])];
}

export const linkStrength = (link: SpecLink) => link.out.length + link.in.length;

export function linksForFeature(id: string, views: ReadonlyMap<string, SpecFeatureView>): SpecLink[] {
	const home = views.get(id);
	if (!home) return [];
	const links = new Map<string, SpecLink>();
	const linkTo = (featureId: string) => {
		let link = links.get(featureId);
		if (!link) links.set(featureId, (link = { featureId, out: [], in: [], declared: false }));
		return link;
	};
	for (const rule of home.rules) for (const ref of rule.refs) if (views.has(ref)) linkTo(ref).out.push(rule);
	for (const ref of declaredRefs(home.entry)) if (ref !== id && views.has(ref)) linkTo(ref).declared = true;
	for (const other of views.values()) {
		if (other.id === id) continue;
		for (const rule of other.rules) if (rule.refs.includes(id)) linkTo(other.id).in.push(rule);
		if (declaredRefs(other.entry).includes(id)) linkTo(other.id).declared = true;
	}
	return [...links.values()].sort((a, b) => linkStrength(b) - linkStrength(a));
}

/** Matching features by id, each with its matching rules. */
export function searchSpecs(views: readonly SpecFeatureView[], query: string): Map<string, SpecRuleView[]> {
	const q = query.trim().toLowerCase();
	const hits = new Map<string, SpecRuleView[]>();
	if (!q) return hits;
	for (const view of views) {
		const rules = view.rules.filter((r) => r.id.toLowerCase() === q || `${r.title} ${r.body} ${r.gapKind} ${r.gap} ${r.exceptions.map((e) => `${e.when} ${e.then}`).join(" ")}`.toLowerCase().includes(q));
		if (rules.length > 0 || view.title.toLowerCase().includes(q) || view.summary.toLowerCase().includes(q) || view.area.toLowerCase().includes(q) || view.id.toLowerCase() === q) {
			hits.set(view.id, rules);
		}
	}
	return hits;
}
