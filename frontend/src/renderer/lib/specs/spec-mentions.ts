// Fork addition (Specs): a project's features in the message box's `@` menu. A picked one links to its spec.
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { MenuLevel, Suggestion } from "../../components/chat/composerSuggest";
import { SPECS_QUERY_ROOT, useSpecsClient } from "./specs-client";
import type { SpecTree } from "./specs-types";

export interface SpecMention {
	id: string;
	title: string;
	href: string;
}

const LEVEL = "specs";
const MOST_TYPED = 5;
const icon = { kind: "group", group: "specs" } as const;

export const specLink = (projectId: string, featureId: string) => `ao://projects/${encodeURIComponent(projectId)}/specs/${encodeURIComponent(featureId)}`;

export function useSpecMentions(projectId: string, enabled: boolean): readonly SpecMention[] | undefined {
	const client = useSpecsClient();
	const { data } = useQuery<SpecTree>({
		queryKey: [...SPECS_QUERY_ROOT, projectId, "tree"],
		queryFn: ({ signal }) => client.getTree(projectId, signal),
		enabled: enabled && Boolean(projectId),
		staleTime: 60_000,
		retry: false,
	});
	return useMemo(
		() => data?.features.filter((f) => f.status !== "retired").map((f) => ({ id: f.featureId, title: f.title, href: specLink(projectId, f.featureId) })),
		[data, projectId],
	);
}

function row(spec: SpecMention, section?: string): Suggestion {
	return { value: spec.href, label: spec.title, detail: spec.id, section, icon, reference: { kind: "session", href: spec.href, title: `${spec.id} ${spec.title}`, provider: "" } };
}

/** The `@` tree with a level for the project's features. */
export function withSpecLevel(tree: () => Suggestion[], specs: readonly SpecMention[] | undefined, level: MenuLevel, label: string, count: (n: number) => string): Suggestion[] {
	if (level[0] === LEVEL) return [{ value: "\u0000back", label, back: [] }, ...(specs ?? []).map((s) => row(s))];
	const rows = tree();
	if (level.length > 0 || !specs?.length) return rows;
	return [...rows, { value: `\u0000open:${LEVEL}`, label, detail: count(specs.length), opens: [LEVEL], icon }];
}

/** The features a typed `@` finds. An exact id comes before the files, anything else after them. */
export function withSpecMatches(rows: Suggestion[], specs: readonly SpecMention[] | undefined, query: string, section: string): Suggestion[] {
	const q = query.trim().toLowerCase();
	if (!q || !specs?.length) return rows;
	const byId = specs.find((s) => s.id.toLowerCase() === q);
	const words = q.split(/\s+/);
	const found = specs.filter((s) => s !== byId && words.every((w) => `${s.id} ${s.title}`.toLowerCase().includes(w)));
	const matches = found.slice(0, MOST_TYPED).map((s) => row(s, section));
	return byId ? [row(byId, section), ...rows, ...matches] : [...rows, ...matches];
}
