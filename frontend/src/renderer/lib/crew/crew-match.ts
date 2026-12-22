// Fork addition (Crew). Picks the members a request calls for before the
// Captain reads it: a Figma link brings in the Designer, "test" brings in QA.
import { splitComposerLinks } from "../../components/chat/composerLinks";
import { continuesMentionName, mentionText } from "../cloud-mentions";
import type { CrewLink, CrewMember } from "../../types/crew";

/** The request's web links, each once, in order (the composer's own link rules). */
export function linksIn(text: string): CrewLink[] {
	const urls = new Set(splitComposerLinks(text).flatMap((segment) => (segment.href ? [segment.href] : [])));
	return [...urls].map((url) => ({ url, kind: linkKind(url) }));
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

/** A member the request calls in, the hint that did it, and the link the hint was found in, when a link did. */
export interface CrewCall {
	member: CrewMember;
	hint: string;
	link?: CrewLink;
}

/**
 * The members whose "call me when" hints appear in the request, in roster
 * order, each with the first hint that matched. The Captain is not returned:
 * it leads every job anyway. A hint matches a whole word, with or without an
 * ending ("tests", "fixed", "adding"), or anywhere when it contains a dot (a
 * domain); a domain inside one of the request's links names that link.
 */
export function callsFor(text: string, members: readonly CrewMember[]): CrewCall[] {
	const haystack = text.toLowerCase();
	const links = linksIn(text);
	return members.flatMap((member) => {
		if (member.role === "captain") return [];
		const hint = member.callWhen.find((item) => hintMatches(haystack, item));
		if (hint === undefined) return [];
		const domain = hint.trim().toLowerCase();
		const link = domain.includes(".") ? links.find((item) => item.url.toLowerCase().includes(domain)) : undefined;
		return [{ member, hint, link }];
	});
}

/** Word hints compiled once each; a roster has a handful. */
const WORD_HINTS = new Map<string, RegExp>();

function hintMatches(haystack: string, rawHint: string): boolean {
	const hint = rawHint.trim().toLowerCase();
	if (!hint) return false;
	if (hint.includes(".")) return haystack.includes(hint);
	let pattern = WORD_HINTS.get(hint);
	if (!pattern) {
		const escaped = hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		pattern = new RegExp(`(^|[^a-z0-9])${escaped}(s|es|ed|ing)?([^a-z0-9]|$)`);
		WORD_HINTS.set(hint, pattern);
	}
	return pattern.test(haystack);
}

/** A hyphen carries on a crew name, as in the daemon: "@qa-lead" is not QA. */
function continuesCrewName(text: string, index: number): boolean {
	return text.charAt(index) === "-" || continuesMentionName(text, index);
}

/** Whether a post calls the whole crew with "@all". */
export function mentionsEveryone(text: string): boolean {
	return [...text.matchAll(/(?<!\S)@all/gi)].some((match) => !continuesCrewName(text, match.index + match[0].length));
}

/** The text with the member's "@Name" in front, unless it already names them. */
export function addressedTo(member: CrewMember, text: string, members: readonly CrewMember[]): string {
	return mentionsIn(text, members).includes(member.id) ? text : `${mentionText(member)} ${text}`;
}

/**
 * The members a post names with "@", by name or id, any case, each once:
 * "@builder", "@QA" and "@Docs writer". As in the composer, an @ starts the
 * text or follows a space, and the longest name wins.
 */
export function mentionsIn(text: string, members: readonly CrewMember[]): string[] {
	const lower = text.toLowerCase();
	const names = members
		.flatMap((member) => [{ name: member.name.toLowerCase(), id: member.id }, { name: member.id, id: member.id }])
		.sort((a, b) => b.name.length - a.name.length);
	const ids: string[] = [];
	for (let at = lower.indexOf("@"); at >= 0; at = lower.indexOf("@", at + 1)) {
		if (at > 0 && !/\s/.test(lower.charAt(at - 1))) continue;
		const hit = names.find(({ name }) => lower.startsWith(name, at + 1) && !continuesCrewName(lower, at + 1 + name.length));
		if (hit && !ids.includes(hit.id)) ids.push(hit.id);
	}
	return ids;
}
