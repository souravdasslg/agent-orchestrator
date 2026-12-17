// Fork addition (Shell). Data normalization, highlight splitting, deduplication,
// and ranking for the full-page Search results view.

import type { components } from "../../../api/schema";
import { agentLabel } from "../agent-options";
import { isBotSession, withoutBotSessions } from "../bots";
import {
	fileSearchSessions,
	titleHighlights,
	workspaceFileSearchTarget,
	type WorkspaceFileSearchTarget,
} from "../command-palette";
import { sessionBranchPresentation } from "../session-branch";
import { isArchivedSession } from "../standalone-archive";
import {
	isScratchpadWorkspace,
	primaryPR,
	sessionIsActive,
	STANDALONE_WORKSPACE_ID,
	workerSessions,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { visibleLocalWorkspaces } from "./archive-helpers";
import { classifySessionNeedsYou } from "./needs-you";

export type SessionSearchResultDto = components["schemas"]["SessionSearchResult"];
export type ConversationSearchHitDto = components["schemas"]["ConversationSearchHitResponse"];
export type WorkspaceContentSearchHitDto = components["schemas"]["WorkspaceContentSearchHitResponse"];

export type SearchResultCategory = "all" | "projects" | "sessions" | "chats" | "files";

export type HighlightSpan = {
	start: number;
	end: number;
};

export type TextSegment = {
	text: string;
	hit: boolean;
};

export type SearchSessionStatusTone = "working" | "needsYou" | "merged" | "archived" | "ready" | "idle";

export interface SearchProjectHit {
	kind: "project";
	id: string;
	projectId: string;
	name: string;
	path: string;
	sessionCount: number;
}

export interface SearchSessionHit {
	kind: "session";
	id: string;
	sessionId: string;
	projectId: string;
	projectName: string;
	title: string;
	subtitle: string;
	provider?: string;
	statusTone: SearchSessionStatusTone;
	updatedAt?: string;
	archived: boolean;
	messageId?: string;
	snippet?: string;
	highlights?: readonly HighlightSpan[];
	matchKind?: string;
	reviewId?: string;
	seq?: number;
}

export interface SearchChatHit {
	kind: "chat";
	id: string;
	source: "session-search" | "conversation-search";
	sessionId: string;
	projectId: string;
	projectName: string;
	sessionTitle: string;
	speaker: string;
	isUser: boolean;
	snippet: string;
	highlights: readonly HighlightSpan[];
	createdAt?: string;
	messageId: string;
	matchKind?: string;
	reviewId?: string;
	seq?: number;
}

export interface SearchFileHit {
	kind: "file";
	id: string;
	sessionId: string;
	projectId: string;
	projectName: string;
	hostId?: string;
	path: string;
	directory: string;
	basename: string;
	line?: number;
	code: string;
	highlights: readonly HighlightSpan[];
}

export type SearchHitItem = SearchProjectHit | SearchSessionHit | SearchChatHit | SearchFileHit;

export interface ContentSearchSource {
	target: WorkspaceFileSearchTarget;
	projectName: string;
	hits: readonly WorkspaceContentSearchHitDto[];
}

const MAX_CONTENT_SEARCH_SESSIONS = 6;

export function parseMarkedText(marked: string): { text: string; highlights: HighlightSpan[] } {
	const highlights: HighlightSpan[] = [];
	let text = "";
	const parts = marked.split(/[\x02\x03]/);
	for (let index = 0; index < parts.length; index += 1) {
		const part = parts[index] ?? "";
		if (index % 2 === 1 && part.length > 0) {
			highlights.push({ start: text.length, end: text.length + part.length });
		}
		text += part;
	}
	return { text, highlights };
}

export function splitHighlightSegments(
	text: string,
	highlights: readonly HighlightSpan[],
): TextSegment[] {
	if (!text || highlights.length === 0) return text ? [{ text, hit: false }] : [];
	const normalized = [...highlights]
		.filter((span) => span.end > span.start && span.start < text.length)
		.map((span) => ({
			start: Math.max(0, span.start),
			end: Math.min(text.length, span.end),
		}))
		.sort((left, right) => left.start - right.start);

	const merged: HighlightSpan[] = [];
	for (const span of normalized) {
		const prev = merged[merged.length - 1];
		if (prev && span.start <= prev.end) {
			prev.end = Math.max(prev.end, span.end);
		} else {
			merged.push({ ...span });
		}
	}

	const segments: TextSegment[] = [];
	let cursor = 0;
	for (const span of merged) {
		if (span.start > cursor) {
			segments.push({ text: text.slice(cursor, span.start), hit: false });
		}
		segments.push({ text: text.slice(span.start, span.end), hit: true });
		cursor = span.end;
	}
	if (cursor < text.length) {
		segments.push({ text: text.slice(cursor), hit: false });
	}
	return segments;
}

export function splitQueryHighlights(text: string, query: string): TextSegment[] {
	const trimmed = query.trim();
	if (!trimmed) return text ? [{ text, hit: false }] : [];
	return splitHighlightSegments(text, titleHighlights(trimmed, text));
}

function workspaceDisplayName(workspace: WorkspaceSummary, quickSessionsLabel: string): string {
	return workspace.id === STANDALONE_WORKSPACE_ID || isScratchpadWorkspace(workspace)
		? quickSessionsLabel
		: workspace.name;
}

function indexLocalSessions(workspaces: readonly WorkspaceSummary[], quickSessionsLabel: string) {
	const visible = visibleLocalWorkspaces(workspaces);
	const workspaceNames = new Map<string, string>();
	const workerById = new Map<string, { workspace: WorkspaceSummary; session: WorkspaceSession }>();
	const sessionById = new Map<string, { workspace: WorkspaceSummary; session: WorkspaceSession }>();
	const localBotIds = new Set<string>();

	for (const workspace of visible) {
		workspaceNames.set(workspace.id, workspaceDisplayName(workspace, quickSessionsLabel));
		for (const session of workspace.sessions) {
			if (isBotSession(session)) {
				localBotIds.add(session.id);
				continue;
			}
			sessionById.set(session.id, { workspace, session });
			if (session.kind === "worker") {
				workerById.set(session.id, { workspace, session });
			}
		}
	}

	const resolveProjectName = (projectId: string, fallbackName?: string): string => {
		const known = workspaceNames.get(projectId);
		if (known) return known;
		if (!projectId || projectId === STANDALONE_WORKSPACE_ID) return quickSessionsLabel;
		return fallbackName || projectId;
	};

	return { visible, workspaceNames, workerById, sessionById, localBotIds, resolveProjectName };
}

export function selectContentSearchTargets(
	workspaces: readonly WorkspaceSummary[],
): Array<{ target: WorkspaceFileSearchTarget; projectName: string }> {
	const visible = visibleLocalWorkspaces(workspaces);
	const targets: Array<{ target: WorkspaceFileSearchTarget; projectName: string }> = [];
	for (const workspace of visible) {
		if (workspace.id === STANDALONE_WORKSPACE_ID || isScratchpadWorkspace(workspace)) continue;
		const sessions = fileSearchSessions(workspace).filter((session) => sessionIsActive(session) && !isArchivedSession(session));
		const chosen = sessions[0];
		if (!chosen) continue;
		targets.push({
			target: workspaceFileSearchTarget(workspace, chosen),
			projectName: workspace.name,
		});
		if (targets.length >= MAX_CONTENT_SEARCH_SESSIONS) break;
	}
	return targets;
}

function queryMatchesTokens(haystack: string, tokens: readonly string[]): boolean {
	if (tokens.length === 0) return false;
	const lower = haystack.toLowerCase();
	return tokens.every((token) => lower.includes(token));
}

function sessionStatusTone(session: WorkspaceSession): SearchSessionStatusTone {
	const archived = isArchivedSession(session);
	const pr = primaryPR(session);
	if (pr?.state === "merged" || session.status === "merged") return "merged";
	if (archived) return "archived";
	if (classifySessionNeedsYou(session) !== null) return "needsYou";
	if (session.status === "working" || session.activity?.state === "active") return "working";
	if (session.kanbanColumn === "ready") return "ready";
	return "idle";
}

function sessionSubtitle(
	workspaceName: string,
	session: WorkspaceSession,
	archivedLabel: string,
): string {
	const branch = sessionBranchPresentation(session).branch;
	const pr = primaryPR(session);
	const archived = isArchivedSession(session);
	const detail = archived && pr?.state !== "merged"
		? archivedLabel
		: pr
			? `PR #${pr.number}`
			: branch || undefined;
	return [workspaceName, detail].filter(Boolean).join(" · ");
}

export function buildProjectSearchHits(
	workspaces: readonly WorkspaceSummary[],
	query: string,
): SearchProjectHit[] {
	const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return [];
	const needle = query.trim().toLowerCase();

	return visibleLocalWorkspaces(workspaces)
		.filter((workspace) => workspace.id !== STANDALONE_WORKSPACE_ID && !isScratchpadWorkspace(workspace))
		.filter((workspace) => queryMatchesTokens(`${workspace.name}\n${workspace.path}`, tokens))
		.map((workspace) => ({
			kind: "project" as const,
			id: `project:${workspace.id}`,
			projectId: workspace.id,
			name: workspace.name,
			path: workspace.path,
			sessionCount: withoutBotSessions(workerSessions(workspace.sessions)).filter((s) => !isArchivedSession(s)).length,
		}))
		.sort((left, right) => {
			const leftPrefix = left.name.toLowerCase().startsWith(needle) ? 0 : 1;
			const rightPrefix = right.name.toLowerCase().startsWith(needle) ? 0 : 1;
			return leftPrefix - rightPrefix || left.name.localeCompare(right.name);
		});
}

export function buildSessionResultHits(
	workspaces: readonly WorkspaceSummary[],
	sessionSearchResults: readonly SessionSearchResultDto[],
	query: string,
	labels: { quickSessions: string; archived: string },
): SearchSessionHit[] {
	const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (tokens.length === 0) return [];

	const { workerById, localBotIds, resolveProjectName } = indexLocalSessions(workspaces, labels.quickSessions);
	const resultsById = new Map<string, SearchSessionHit>();

	// First add workspace sessions whose metadata directly matches the query.
	for (const { workspace, session } of workerById.values()) {
		const branch = sessionBranchPresentation(session).branch ?? "";
		const prNumbers = (session.prs ?? []).map((pr) => `#${pr.number}`).join(" ");
		const projectName = resolveProjectName(workspace.id);
		const haystack = [session.title, branch, projectName, prNumbers, session.displayStatus ?? "", session.status].join("\n");
		if (!queryMatchesTokens(haystack, tokens)) continue;
		resultsById.set(session.id, {
			kind: "session",
			id: `session:${session.id}`,
			sessionId: session.id,
			projectId: workspace.id,
			projectName,
			title: session.title || session.id,
			subtitle: sessionSubtitle(projectName, session, labels.archived),
			provider: session.provider,
			statusTone: sessionStatusTone(session),
			updatedAt: session.updatedAt,
			archived: isArchivedSession(session),
		});
	}

	// Merge daemon session-search matches (enriching existing entries with match metadata,
	// or adding older/unloaded sessions returned by the search index).
	for (const hit of sessionSearchResults) {
		if (localBotIds.has(hit.sessionId)) continue;
		const existing = resultsById.get(hit.sessionId);
		const found = workerById.get(hit.sessionId);
		if (existing) {
			if (!existing.messageId && hit.messageId) {
				existing.messageId = hit.messageId;
				existing.snippet = hit.snippet;
				existing.highlights = hit.highlights;
				existing.matchKind = hit.kind;
				existing.reviewId = hit.reviewId;
				existing.seq = hit.seq;
			}
			continue;
		}
		const projectId = found?.workspace.id ?? hit.projectId;
		const projectName = resolveProjectName(projectId, hit.projectName);
		const archived = found ? isArchivedSession(found.session) : hit.sessionState === "terminated";
		const statusTone: SearchSessionStatusTone = found
			? sessionStatusTone(found.session)
			: archived
				? "archived"
				: "idle";
		const subtitle = found
			? sessionSubtitle(projectName, found.session, labels.archived)
			: [projectName, archived ? labels.archived : hit.harness].filter(Boolean).join(" · ");
		resultsById.set(hit.sessionId, {
			kind: "session",
			id: `session:${hit.sessionId}`,
			sessionId: hit.sessionId,
			projectId,
			projectName,
			title: found?.session.title || hit.sessionName || hit.title || hit.sessionId,
			subtitle,
			provider: found?.session.provider ?? hit.harness,
			statusTone,
			updatedAt: found?.session.updatedAt ?? hit.createdAt,
			archived,
			messageId: hit.messageId,
			snippet: hit.snippet,
			highlights: hit.highlights,
			matchKind: hit.kind,
			reviewId: hit.reviewId,
			seq: hit.seq,
		});
	}

	return [...resultsById.values()].sort((left, right) => {
		const leftActive = left.archived ? 1 : 0;
		const rightActive = right.archived ? 1 : 0;
		if (leftActive !== rightActive) return leftActive - rightActive;
		return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
	});
}

export function buildChatResultHits(
	workspaces: readonly WorkspaceSummary[],
	conversationHits: readonly ConversationSearchHitDto[],
	sessionSearchResults: readonly SessionSearchResultDto[],
	labels: { quickSessions: string; you: string; chatFallback: string },
): SearchChatHit[] {
	const { sessionById, localBotIds, resolveProjectName } = indexLocalSessions(workspaces, labels.quickSessions);
	const seen = new Set<string>();
	const results: SearchChatHit[] = [];

	for (const hit of sessionSearchResults) {
		if (localBotIds.has(hit.sessionId)) continue;
		if (hit.kind !== "user" && hit.kind !== "assistant") continue;
		if (!hit.snippet.trim()) continue;
		const key = `${hit.sessionId}:${hit.messageId || hit.seq || hit.snippet}`;
		if (seen.has(key)) continue;
		seen.add(key);

		const found = sessionById.get(hit.sessionId);
		const isUser = hit.kind === "user";
		const provider = found?.session.provider ?? hit.harness;
		results.push({
			kind: "chat",
			id: `chat:session:${key}`,
			source: "session-search",
			sessionId: hit.sessionId,
			projectId: found?.workspace.id ?? hit.projectId,
			projectName: resolveProjectName(found?.workspace.id ?? hit.projectId, hit.projectName),
			sessionTitle: found?.session.title || hit.sessionName || hit.title || labels.chatFallback,
			speaker: isUser ? labels.you : agentLabel(provider) || provider || labels.chatFallback,
			isUser,
			snippet: hit.snippet.replace(/\s+/g, " ").trim(),
			highlights: hit.highlights ?? [],
			createdAt: hit.createdAt,
			messageId: hit.messageId ?? "",
			matchKind: hit.kind,
			reviewId: hit.reviewId,
			seq: hit.seq,
		});
	}

	for (const hit of conversationHits) {
		if (!hit.sessionId || localBotIds.has(hit.sessionId)) continue;
		const found = sessionById.get(hit.sessionId);
		if (!found) continue;
		const key = `${hit.sessionId}:${hit.messageId}`;
		if (seen.has(key)) continue;
		seen.add(key);

		const parsed = parseMarkedText(hit.text.replace(/\s+/g, " ").trim());
		const provider = found.session.provider;
		results.push({
			kind: "chat",
			id: `chat:conv:${hit.messageId}`,
			source: "conversation-search",
			sessionId: hit.sessionId,
			projectId: found.workspace.id,
			projectName: resolveProjectName(found.workspace.id),
			sessionTitle: hit.title || found.session.title || labels.chatFallback,
			speaker: agentLabel(provider) || provider || labels.chatFallback,
			isUser: false,
			snippet: parsed.text,
			highlights: parsed.highlights,
			createdAt: found.session.updatedAt,
			messageId: hit.messageId,
			reviewId: hit.reviewId,
		});
	}

	return results;
}

function splitPathParts(filePath: string): { directory: string; basename: string } {
	const slash = filePath.lastIndexOf("/");
	if (slash < 0) return { directory: "", basename: filePath };
	return {
		directory: filePath.slice(0, slash + 1),
		basename: filePath.slice(slash + 1),
	};
}

export function buildFileResultHits(
	contentSources: readonly ContentSearchSource[],
	sessionSearchResults: readonly SessionSearchResultDto[],
	workspaces: readonly WorkspaceSummary[],
	quickSessionsLabel: string,
): SearchFileHit[] {
	const seen = new Set<string>();
	const results: SearchFileHit[] = [];

	for (const source of contentSources) {
		for (const hit of source.hits) {
			const dedupeKey = `${source.target.projectId}:${hit.path}:${hit.line}`;
			if (seen.has(dedupeKey)) continue;
			seen.add(dedupeKey);
			const { directory, basename } = splitPathParts(hit.path);
			const parsed = parseMarkedText(hit.text.trim());
			results.push({
				kind: "file",
				id: `file:${source.target.sessionId}:${hit.path}:${hit.line}`,
				sessionId: source.target.sessionId,
				projectId: source.target.projectId,
				projectName: source.projectName,
				hostId: source.target.hostId,
				path: hit.path,
				directory,
				basename,
				line: hit.line,
				code: parsed.text,
				highlights: parsed.highlights,
			});
		}
	}

	const visible = visibleLocalWorkspaces(workspaces);
	const workspaceNames = new Map(visible.map((ws) => [ws.id, ws.name]));

	for (const hit of sessionSearchResults) {
		if (hit.kind !== "path") continue;
		const pathText = (hit.title || hit.snippet).trim();
		if (!pathText) continue;
		const dedupeKey = `${hit.projectId}:${pathText}:0`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		const { directory, basename } = splitPathParts(pathText);
		const projectName =
			!hit.projectId || hit.projectId === STANDALONE_WORKSPACE_ID
				? quickSessionsLabel
				: (workspaceNames.get(hit.projectId) ?? hit.projectName ?? hit.projectId);
		results.push({
			kind: "file",
			id: `file:path:${hit.sessionId}:${pathText}`,
			sessionId: hit.sessionId,
			projectId: hit.projectId,
			projectName,
			path: pathText,
			directory,
			basename,
			code: hit.snippet.trim(),
			highlights: hit.highlights ?? [],
		});
	}

	return results;
}

export function countDistinctProjects(items: readonly SearchHitItem[]): number {
	const projectIds = new Set<string>();
	for (const item of items) {
		if (item.projectId) projectIds.add(item.projectId);
	}
	return projectIds.size;
}

export function recentLocalSessions(
	workspaces: readonly WorkspaceSummary[],
	labels: { quickSessions: string; archived: string },
	limit = 6,
): SearchSessionHit[] {
	const visible = visibleLocalWorkspaces(workspaces);
	const hits: SearchSessionHit[] = [];
	for (const workspace of visible) {
		const projectName =
			workspace.id === STANDALONE_WORKSPACE_ID || isScratchpadWorkspace(workspace)
				? labels.quickSessions
				: workspace.name;
		for (const session of withoutBotSessions(workerSessions(workspace.sessions))) {
			hits.push({
				kind: "session",
				id: `recent:${session.id}`,
				sessionId: session.id,
				projectId: workspace.id,
				projectName,
				title: session.title || session.id,
				subtitle: sessionSubtitle(projectName, session, labels.archived),
				provider: session.provider,
				statusTone: sessionStatusTone(session),
				updatedAt: session.updatedAt,
				archived: isArchivedSession(session),
			});
		}
	}
	return hits
		.sort((left, right) => {
			const leftArch = left.archived ? 1 : 0;
			const rightArch = right.archived ? 1 : 0;
			if (leftArch !== rightArch) return leftArch - rightArch;
			return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
		})
		.slice(0, limit);
}
