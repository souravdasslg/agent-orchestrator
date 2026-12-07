// Fork addition (Crew). Picks the members a request calls for before the
// Captain reads it: a Figma link brings in the Designer, "test" brings in QA.
import type { CrewLink, CrewMember } from "../../types/crew";

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/gi;

export function linksIn(text: string): CrewLink[] {
	const seen = new Set<string>();
	const links: CrewLink[] = [];
	for (const match of text.matchAll(URL_PATTERN)) {
		const url = match[0].replace(/[.,;:!?]+$/, "");
		if (seen.has(url)) continue;
		seen.add(url);
		links.push({ url, kind: linkKind(url) });
	}
	return links;
}

function linkKind(url: string): CrewLink["kind"] {
	let host = "";
	try {
		host = new URL(url).hostname.toLowerCase();
	} catch {
		return "other";
	}
	if (host === "figma.com" || host.endsWith(".figma.com")) return "figma";
	if (host === "github.com" || host.endsWith(".github.com")) return "github";
	return "other";
}

/**
 * The members whose "call me when" hints appear in the request, in roster
 * order. The Captain is not returned: it leads every job anyway. A hint
 * matches a whole word, with or without an ending ("tests", "fixed",
 * "adding"), or anywhere when it contains a dot (a domain).
 */
export function membersCalledBy(text: string, members: readonly CrewMember[]): CrewMember[] {
	return members.filter((member) => member.role !== "captain" && hintCalling(text, member) !== undefined);
}

/** The first of the member's hints the request matches, if any. */
export function hintCalling(text: string, member: Pick<CrewMember, "callWhen">): string | undefined {
	const haystack = text.toLowerCase();
	return member.callWhen.find((hint) => hintMatches(haystack, hint));
}

function hintMatches(haystack: string, rawHint: string): boolean {
	const hint = rawHint.trim().toLowerCase();
	if (!hint) return false;
	if (hint.includes(".")) return haystack.includes(hint);
	const escaped = hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(^|[^a-z0-9])${escaped}(s|es|ed|ing)?([^a-z0-9]|$)`).test(haystack);
}

/** "@Builder" and "@qa" in a post name members by their name, any case. */
export function mentionsIn(text: string, members: readonly CrewMember[]): string[] {
	const ids: string[] = [];
	for (const match of text.matchAll(/@([\p{L}\p{N}_-]+)/gu)) {
		const name = match[1].toLowerCase();
		const member = members.find((item) => item.name.toLowerCase() === name || item.id === name);
		if (member && !ids.includes(member.id)) ids.push(member.id);
	}
	return ids;
}
