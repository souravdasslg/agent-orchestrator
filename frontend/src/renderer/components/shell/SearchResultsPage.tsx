// Fork addition (Shell). Full-page Search results view behind the Command bar:
// sessions, chat messages, file lines, and matching projects with highlighted
// matches, category filters, keyboard navigation, and indexing notices.

import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
	Archive,
	Check,
	CircleAlert,
	FileCode2,
	FolderGit2,
	GitMerge,
	Info,
	Loader2,
	MessageSquare,
	MessageSquareDot,
	Search,
	X,
} from "@/components/app-icons";
import {
	useSessionSearchIndexStatus,
	type SessionSearchResponse,
} from "../../hooks/usePaletteSessionSearch";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { apiErrorCode } from "../../lib/api-client";
import { apiErrorException } from "../../lib/api-error-exception";
import {
	commandPaletteChatSearchQueryOptions,
	commandPaletteContentSearchQueryOptions,
} from "../../lib/command-palette-file-search";
import { useClockNowMs } from "../../lib/format-time";
import { clientForSessionHost } from "../../lib/host-clients";
import { LOCAL_HOST } from "../../lib/hosts";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { isMacPlatform } from "../../lib/platform";
import { isQueryRefinement } from "../../lib/session-search-machines";
import { revealSessionSearchMatch } from "../../lib/session-search-reveal";
import { formatArchiveAge } from "../../lib/shell/archive-helpers";
import {
	isEditableElement,
	isOverlayLayerOpen,
	navigateBackOrHome,
	usePageEscape,
	type PageEscapeRouter,
} from "../../lib/shell/page-escape";
import {
	buildChatResultHits,
	buildFileResultHits,
	buildProjectSearchHits,
	buildSessionResultHits,
	countDistinctProjects,
	recentLocalSessions,
	selectContentSearchTargets,
	splitHighlightSegments,
	splitQueryHighlights,
	type ContentSearchSource,
	type SearchChatHit,
	type SearchFileHit,
	type SearchHitItem,
	type SearchProjectHit,
	type SearchResultCategory,
	type SearchSessionHit,
	type SearchSessionStatusTone,
	type TextSegment,
} from "../../lib/shell/search-results";
import { useUiStore } from "../../stores/ui-store";
import type { WorkspaceSummary } from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { ShellHeader } from "./ShellHeader";
import "./search-results-page.css";

const EMPTY_WORKSPACES: WorkspaceSummary[] = [];
const ESC_KEY_LABEL = "esc";
const SEARCH_DEBOUNCE_MS = 150;
const SEARCH_MIN_CHARS = 2;
const FULL_PAGE_SESSION_SEARCH_LIMIT = 50;
const SESSION_SEARCH_UNAVAILABLE = "SESSION_SEARCH_UNAVAILABLE";

function HighlightedText({ segments }: { segments: readonly TextSegment[] }) {
	return (
		<>
			{segments.map((segment, index) =>
				segment.hit ? (
					<mark key={index} className="bhq-srch-mark" data-bhq-search-mark="true">
						{segment.text}
					</mark>
				) : (
					<span key={index}>{segment.text}</span>
				),
			)}
		</>
	);
}

function SessionStatusBadge({ tone }: { tone: SearchSessionStatusTone }) {
	const { t } = useTranslation();
	switch (tone) {
		case "working":
			return (
				<span className="bhq-srch-status" data-tone="working">
					<span className="bhq-srch-spin" aria-hidden="true" />
					<span>{t("shell.session.statusWorking")}</span>
				</span>
			);
		case "needsYou":
			return (
				<span className="bhq-srch-status" data-tone="needsYou">
					<CircleAlert className="size-icon-sm" aria-hidden="true" />
					<span>{t("shell.session.statusNeedsYou")}</span>
				</span>
			);
		case "merged":
			return (
				<span className="bhq-srch-status" data-tone="merged">
					<GitMerge className="size-icon-sm" aria-hidden="true" />
					<span>{t("shell.session.statusMerged")}</span>
				</span>
			);
		case "archived":
			return (
				<span className="bhq-srch-status" data-tone="archived">
					<Archive className="size-icon-sm" aria-hidden="true" />
					<span>{t("shell.session.statusArchived")}</span>
				</span>
			);
		case "ready":
			return (
				<span className="bhq-srch-status" data-tone="ready">
					<Check className="size-icon-sm" aria-hidden="true" />
					<span>{t("shell.session.statusReadyToMerge")}</span>
				</span>
			);
		default:
			return (
				<span className="bhq-srch-status" data-tone="idle">
					<span>{t("shell.session.statusIdle")}</span>
				</span>
			);
	}
}

export function SearchResultsPage({ query: routeQuery = "" }: { query?: string }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const router = useRouter({ warn: false });
	const workspaceQuery = useWorkspaceQuery();
	const isMac = isMacPlatform();

	const [inputValue, setInputValue] = useState(routeQuery);
	const [debouncedQuery, setDebouncedQuery] = useState(routeQuery.trim());
	const [category, setCategory] = useState<SearchResultCategory>("all");
	const [activeId, setActiveId] = useState<string | null>(null);

	const pageRef = useRef<HTMLElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const scrollToActiveRef = useRef(false);
	const lastSyncedRouteQueryRef = useRef(routeQuery.trim());

	// Sync only on external route changes (Back/Forward or Command bar), not our own replace-sync echo.
	useEffect(() => {
		const normalizedRoute = routeQuery.trim();
		if (normalizedRoute === lastSyncedRouteQueryRef.current) return;
		lastSyncedRouteQueryRef.current = normalizedRoute;
		setInputValue(routeQuery);
		setDebouncedQuery(normalizedRoute);
		setActiveId(null);
	}, [routeQuery]);

	const trimmedInput = inputValue.trim();

	useEffect(() => {
		if (trimmedInput === debouncedQuery) return;
		const timer = window.setTimeout(() => setDebouncedQuery(trimmedInput), SEARCH_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [debouncedQuery, trimmedInput]);

	const updateQuery = (next: string) => {
		setInputValue(next);
		setActiveId(null);
		const normalized = next.trim();
		if (normalized !== lastSyncedRouteQueryRef.current) {
			lastSyncedRouteQueryRef.current = normalized;
			void navigate({
				to: "/search",
				search: normalized.length > 0 ? { q: normalized } : {},
				replace: true,
			});
		}
	};

	const workspaces = workspaceQuery.data ?? EMPTY_WORKSPACES;
	const daemonSearchEnabled = debouncedQuery.length >= SEARCH_MIN_CHARS;

	const sessionSearchQuery = useQuery<SessionSearchResponse | null>({
		queryKey: ["session-search", LOCAL_HOST, debouncedQuery, "full-page"],
		enabled: daemonSearchEnabled,
		placeholderData: (previous, previousQuery) => {
			const previousText = previousQuery?.queryKey[2];
			return typeof previousText === "string" && isQueryRefinement(previousText, debouncedQuery)
				? previous
				: undefined;
		},
		staleTime: 5_000,
		retry: false,
		queryFn: async ({ signal }): Promise<SessionSearchResponse | null> => {
			const { data, error } = await clientForSessionHost(LOCAL_HOST).GET("/api/v1/search/sessions", {
				signal,
				params: { query: { q: debouncedQuery, limit: FULL_PAGE_SESSION_SEARCH_LIMIT } },
			});
			if (error && apiErrorCode(error) === SESSION_SEARCH_UNAVAILABLE) return null;
			if (error) throw apiErrorException(error, t("command.searchSessionsError"));
			return data ?? null;
		},
	});

	const indexStatusQuery = useSessionSearchIndexStatus(LOCAL_HOST, true);

	const chatSearchQuery = useQuery({
		...commandPaletteChatSearchQueryOptions(debouncedQuery, t("command.searchChatsError")),
		enabled: daemonSearchEnabled,
		placeholderData: keepPreviousData,
		retry: false,
	});

	const contentTargets = useMemo(() => selectContentSearchTargets(workspaces), [workspaces]);

	const combineContentQueries = useCallback(
		(results: Array<{ data?: { results: Array<{ path: string; line: number; text: string }> }; isFetching: boolean }>) => ({
			sources: daemonSearchEnabled
				? contentTargets.map<ContentSearchSource>((entry, index) => ({
						target: entry.target,
						projectName: entry.projectName,
						hits: results[index]?.data?.results ?? [],
					}))
				: [],
			isFetching: daemonSearchEnabled && results.some((entry) => entry.isFetching),
		}),
		[contentTargets, daemonSearchEnabled],
	);

	const contentSearch = useQueries({
		queries: contentTargets.map(({ target }) => ({
			...commandPaletteContentSearchQueryOptions(target, debouncedQuery, t("command.searchContentError")),
			enabled: daemonSearchEnabled,
			retry: false,
		})),
		combine: combineContentQueries,
	});
	const contentSources = contentSearch.sources;

	const sessionSearchResults = daemonSearchEnabled ? (sessionSearchQuery.data?.results ?? []) : [];
	const conversationHits = daemonSearchEnabled ? (chatSearchQuery.data?.results ?? []) : [];

	const quickSessionsLabel = t("shell.archive.quickSessions");
	const archivedLabel = t("shell.session.statusArchived").toLowerCase();
	const youLabel = t("shell.search.speakerYou");
	const chatFallbackLabel = t("command.chatFallback");

	const projectHits = useMemo(
		() => buildProjectSearchHits(workspaces, trimmedInput),
		[trimmedInput, workspaces],
	);

	const sessionHits = useMemo(
		() =>
			buildSessionResultHits(workspaces, sessionSearchResults, trimmedInput, {
				quickSessions: quickSessionsLabel,
				archived: archivedLabel,
			}),
		[archivedLabel, quickSessionsLabel, sessionSearchResults, trimmedInput, workspaces],
	);

	const chatHits = useMemo(
		() =>
			daemonSearchEnabled
				? buildChatResultHits(workspaces, conversationHits, sessionSearchResults, {
						quickSessions: quickSessionsLabel,
						you: youLabel,
						chatFallback: chatFallbackLabel,
					})
				: [],
		[chatFallbackLabel, conversationHits, daemonSearchEnabled, quickSessionsLabel, sessionSearchResults, workspaces, youLabel],
	);

	const fileHits = useMemo(
		() =>
			daemonSearchEnabled
				? buildFileResultHits(contentSources, sessionSearchResults, workspaces, quickSessionsLabel)
				: [],
		[contentSources, daemonSearchEnabled, quickSessionsLabel, sessionSearchResults, workspaces],
	);

	const recentHits = useMemo(
		() =>
			trimmedInput.length === 0
				? recentLocalSessions(workspaces, { quickSessions: quickSessionsLabel, archived: archivedLabel })
				: [],
		[archivedLabel, quickSessionsLabel, trimmedInput.length, workspaces],
	);

	// Reset category if "projects" tab disappears when no projects match the edited query.
	useEffect(() => {
		if (category === "projects" && projectHits.length === 0) {
			setCategory("all");
		}
	}, [category, projectHits.length]);

	const allHits = useMemo<SearchHitItem[]>(
		() => [...projectHits, ...sessionHits, ...chatHits, ...fileHits],
		[chatHits, fileHits, projectHits, sessionHits],
	);

	const visibleSections = useMemo(() => {
		const sections: Array<{
			id: Exclude<SearchResultCategory, "all">;
			label: string;
			items: SearchHitItem[];
		}> = [];
		if (trimmedInput.length === 0) {
			if (recentHits.length > 0) {
				sections.push({
					id: "sessions",
					label: t("shell.search.recentHeading"),
					items: recentHits,
				});
			}
			return sections;
		}
		if ((category === "all" || category === "projects") && projectHits.length > 0) {
			sections.push({ id: "projects", label: t("shell.search.sectionProjects"), items: projectHits });
		}
		if ((category === "all" || category === "sessions") && sessionHits.length > 0) {
			sections.push({ id: "sessions", label: t("shell.search.sectionSessions"), items: sessionHits });
		}
		if ((category === "all" || category === "chats") && chatHits.length > 0) {
			sections.push({ id: "chats", label: t("shell.search.sectionChats"), items: chatHits });
		}
		if ((category === "all" || category === "files") && fileHits.length > 0) {
			sections.push({ id: "files", label: t("shell.search.sectionFiles"), items: fileHits });
		}
		return sections;
	}, [category, chatHits, fileHits, projectHits, recentHits, sessionHits, t, trimmedInput.length]);

	const flatVisibleItems = useMemo(
		() => visibleSections.flatMap((section) => section.items),
		[visibleSections],
	);
	const nowMs = useClockNowMs(flatVisibleItems.length > 0, 60_000);

	const resolvedActiveId = useMemo(() => {
		if (flatVisibleItems.length === 0) return null;
		if (activeId && flatVisibleItems.some((item) => item.id === activeId)) return activeId;
		return flatVisibleItems[0]?.id ?? null;
	}, [activeId, flatVisibleItems]);

	const activeItem = useMemo(
		() => flatVisibleItems.find((item) => item.id === resolvedActiveId),
		[flatVisibleItems, resolvedActiveId],
	);

	useLayoutEffect(() => {
		if (!scrollToActiveRef.current || !resolvedActiveId) return;
		scrollToActiveRef.current = false;
		const rows = pageRef.current?.querySelectorAll<HTMLElement>("[data-search-row]");
		const row = rows ? Array.from(rows).find((el) => el.dataset.searchRow === resolvedActiveId) : undefined;
		row?.scrollIntoView({ block: "nearest", inline: "nearest" });
	});

	usePageEscape();

	const openItem = useCallback(
		(item: SearchHitItem) => {
			switch (item.kind) {
				case "project":
					void navigate(projectNavigateTarget(item.projectId));
					return;
				case "session":
					if (item.messageId) {
						revealSessionSearchMatch({
							sessionId: item.sessionId,
							messageId: item.messageId,
							snippet: item.snippet ?? "",
							highlights: item.highlights,
							matchKind: item.matchKind,
							reviewId: item.reviewId,
							seq: item.seq,
						});
					}
					void navigate(sessionNavigateTarget(item.projectId, item.sessionId));
					return;
				case "chat":
					if (item.source === "session-search" && item.messageId) {
						revealSessionSearchMatch({
							sessionId: item.sessionId,
							messageId: item.messageId,
							snippet: item.snippet,
							highlights: item.highlights,
							matchKind: item.matchKind,
							reviewId: item.reviewId,
							seq: item.seq,
						});
					} else if (item.messageId) {
						useUiStore
							.getState()
							.requestChatMessageFocus(item.sessionId, item.messageId, item.snippet.replace(/^…|…$/g, ""), item.reviewId);
					}
					void navigate(sessionNavigateTarget(item.projectId, item.sessionId));
					return;
				case "file":
					useUiStore
						.getState()
						.requestWorkspaceFileOpen(item.sessionId, item.path, item.hostId, undefined, item.line);
					void navigate(sessionNavigateTarget(item.projectId, item.sessionId, item.hostId));
					return;
			}
		},
		[navigate],
	);

	const stepSelection = useCallback(
		(delta: 1 | -1) => {
			if (flatVisibleItems.length === 0) return;
			const currentIndex = flatVisibleItems.findIndex((item) => item.id === resolvedActiveId);
			const nextIndex =
				currentIndex < 0
					? 0
					: (currentIndex + delta + flatVisibleItems.length) % flatVisibleItems.length;
			const next = flatVisibleItems[nextIndex];
			if (!next) return;
			scrollToActiveRef.current = true;
			setActiveId(next.id);
		},
		[flatVisibleItems, resolvedActiveId],
	);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			if (isOverlayLayerOpen()) return;
			const target = event.target;
			const inSearchInput = target === inputRef.current;
			if (!inSearchInput && isEditableElement(target)) return;

			if (event.key === "ArrowDown" && !event.metaKey && !event.ctrlKey && !event.altKey) {
				if (flatVisibleItems.length > 0) {
					event.preventDefault();
					stepSelection(1);
				}
				return;
			}
			if (event.key === "ArrowUp" && !event.metaKey && !event.ctrlKey && !event.altKey) {
				if (flatVisibleItems.length > 0) {
					event.preventDefault();
					stepSelection(-1);
				}
				return;
			}
			if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
				const onInteractiveControl =
					!inSearchInput && target instanceof Element && Boolean(target.closest("button, a[href], [role='tab']"));
				if (onInteractiveControl || !activeItem) return;
				event.preventDefault();
				openItem(activeItem);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [activeItem, flatVisibleItems.length, openItem, stepSelection]);

	const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
		if (isOverlayLayerOpen()) return;
		event.preventDefault();
		inputRef.current?.blur();
		if (router) navigateBackOrHome(router as PageEscapeRouter);
	};

	const isSearching =
		daemonSearchEnabled &&
		(trimmedInput !== debouncedQuery ||
			sessionSearchQuery.isFetching ||
			chatSearchQuery.isFetching ||
			contentSearch.isFetching);

	const matchedProjectCount = useMemo(() => countDistinctProjects(allHits), [allHits]);
	const totalCount = allHits.length;

	const readoutText = useMemo(() => {
		if (trimmedInput.length === 0) return "";
		if (isSearching && totalCount === 0) return t("shell.search.searching");
		const resultsPart = t("shell.search.resultsCount", { count: totalCount });
		if (matchedProjectCount <= 0) return resultsPart;
		const projectsPart = t("shell.home.readoutProjects", { count: matchedProjectCount });
		return `${resultsPart} · ${projectsPart}`;
	}, [isSearching, matchedProjectCount, t, totalCount, trimmedInput.length]);

	const indexCoverage = indexStatusQuery.data ?? sessionSearchQuery.data?.coverage ?? null;
	const indexNotice = useMemo(() => {
		if (!daemonSearchEnabled || !indexCoverage) return null;
		let base: string | null = null;
		if (indexCoverage.state === "backfilling") {
			base = t("command.searchSessionsBackfilling", { count: indexCoverage.pendingSources });
		} else if (indexCoverage.state === "unavailable") {
			base = t("command.searchSessionsUnavailable");
		}
		if (!base) return null;
		const extra = indexCoverage.unindexedHarnesses?.length
			? ` ${t("command.searchSessionsUnindexed", { harnesses: indexCoverage.unindexedHarnesses.join(", ") })}`
			: "";
		return `${base}${extra}`;
	}, [daemonSearchEnabled, indexCoverage, t]);

	const hasEndpointError =
		daemonSearchEnabled &&
		!isSearching &&
		(sessionSearchQuery.isError || chatSearchQuery.isError);

	const showShortQueryHint = trimmedInput.length > 0 && trimmedInput.length < SEARCH_MIN_CHARS;
	const showEmptyResults =
		trimmedInput.length > 0 && !isSearching && visibleSections.length === 0;

	const filterTabs: Array<{ id: SearchResultCategory; label: string; count: number }> = [
		{ id: "all", label: t("shell.search.filterAll"), count: totalCount },
		...(projectHits.length > 0
			? [{ id: "projects" as const, label: t("shell.search.filterProjects"), count: projectHits.length }]
			: []),
		{ id: "sessions", label: t("shell.search.filterSessions"), count: sessionHits.length },
		{ id: "chats", label: t("shell.search.filterChats"), count: chatHits.length },
		{ id: "files", label: t("shell.search.filterFiles"), count: fileHits.length },
	];

	const renderRow = (item: SearchHitItem) => {
		const isActive = item.id === resolvedActiveId;
		if (item.kind === "project") {
			return (
				<ProjectResultRow
					key={item.id}
					item={item}
					query={trimmedInput}
					active={isActive}
					onHover={() => setActiveId(item.id)}
					onOpen={() => openItem(item)}
				/>
			);
		}
		if (item.kind === "session") {
			return (
				<SessionResultRow
					key={item.id}
					item={item}
					query={trimmedInput}
					active={isActive}
					nowMs={nowMs}
					onHover={() => setActiveId(item.id)}
					onOpen={() => openItem(item)}
				/>
			);
		}
		if (item.kind === "chat") {
			return (
				<ChatResultRow
					key={item.id}
					item={item}
					query={trimmedInput}
					active={isActive}
					nowMs={nowMs}
					onHover={() => setActiveId(item.id)}
					onOpen={() => openItem(item)}
				/>
			);
		}
		return (
			<FileResultRow
				key={item.id}
				item={item}
				query={trimmedInput}
				active={isActive}
				onHover={() => setActiveId(item.id)}
				onOpen={() => openItem(item)}
			/>
		);
	};

	return (
		<main
			ref={pageRef}
			className="bhq-srch-page"
			data-testid="shell-search"
			data-search-query={trimmedInput}
		>
			<BridgeHorizon />
			<ShellHeader title={t("shell.search.title")} />
			<div className="bhq-srch-scroll">
				<div className="bhq-srch-col">
					<div className="bhq-srch-from" aria-hidden="true">
						<Search className="bhq-srch-from-icon size-icon-xs" aria-hidden="true" />
						<span>{t("shell.command.title")}</span>
						<span>·</span>
						<kbd className="bhq-srch-k">{isMac ? "⌘↵" : "Ctrl+↵"}</kbd>
						<span>{t("shell.command.footerShowAll")}</span>
					</div>

					<div className="bhq-srch-bigq">
						<Search className="bhq-srch-bigq-icon size-icon-lg" aria-hidden="true" />
						<input
							ref={inputRef}
							type="search"
							className="bhq-srch-input"
							data-testid="search-results-input"
							aria-label={t("shell.search.inputAria")}
							placeholder={t("shell.search.inputPlaceholder")}
							value={inputValue}
							onChange={(event) => updateQuery(event.target.value)}
							onKeyDown={handleInputKeyDown}
						/>
						{trimmedInput.length > 0 ? (
							<Button
								type="button"
								size="icon-xs"
								variant="quiet"
								data-testid="search-results-clear"
								aria-label={t("shell.search.clearSearch")}
								onClick={() => {
									updateQuery("");
									inputRef.current?.focus();
								}}
							>
								<X className="size-icon-xs" aria-hidden="true" />
							</Button>
						) : null}
						{readoutText ? (
							<span className="bhq-srch-readout" data-testid="search-results-readout" role="status">
								{isSearching ? <Loader2 className="size-icon-xs animate-spin" aria-hidden="true" /> : null}
								<span>{readoutText}</span>
							</span>
						) : null}
					</div>

					{trimmedInput.length > 0 ? (
						<div className="bhq-srch-bar">
							<div
								role="tablist"
								aria-label={t("shell.search.filterAria")}
								className="bhq-srch-seg"
								data-testid="search-category-tabs"
							>
								{filterTabs.map((tab) => (
									<button
										key={tab.id}
										type="button"
										role="tab"
										aria-selected={category === tab.id}
										className="bhq-srch-tab"
										data-testid={`search-tab-${tab.id}`}
										onClick={() => {
											setCategory(tab.id);
											setActiveId(null);
										}}
									>
										<span>{tab.label}</span>
										<span className="bhq-srch-tab-count">{tab.count}</span>
									</button>
								))}
							</div>

							<div className="bhq-srch-hints" aria-hidden="true">
								<span className="bhq-srch-hint">
									<kbd className="bhq-srch-k">↑</kbd>
									<kbd className="bhq-srch-k">↓</kbd>
									<span>{t("shell.search.hintMove")}</span>
								</span>
								<span className="bhq-srch-hint">
									<kbd className="bhq-srch-k">↵</kbd>
									<span>{t("shell.search.hintOpen")}</span>
								</span>
								<span className="bhq-srch-hint">
									<kbd className="bhq-srch-k">{ESC_KEY_LABEL}</kbd>
									<span>{t("shell.search.hintBack")}</span>
								</span>
							</div>
						</div>
					) : null}

					{showShortQueryHint ? (
						<div role="status" className="bhq-srch-notice" data-testid="search-short-query-hint">
							<Info className="size-icon-sm shrink-0" aria-hidden="true" />
							<span>{t("shell.search.shortQueryHint")}</span>
						</div>
					) : null}

					{indexNotice ? (
						<div role="status" className="bhq-srch-notice" data-testid="search-index-status">
							<Info className="size-icon-sm shrink-0" aria-hidden="true" />
							<span>{indexNotice}</span>
						</div>
					) : null}

					{hasEndpointError ? (
						<div role="alert" className="bhq-srch-notice" data-tone="error" data-testid="search-error-notice">
							<CircleAlert className="size-icon-sm shrink-0" aria-hidden="true" />
							<span>{t("shell.search.errorNotice")}</span>
						</div>
					) : null}

					{trimmedInput.length === 0 && visibleSections.length === 0 ? (
						<BridgePanel
							className="bhq-srch-empty"
							faceClassName="bhq-srch-empty-face"
							data-testid="search-empty-query"
						>
							<Search className="size-icon-display text-muted-foreground" aria-hidden="true" />
							<h2 className="bhq-srch-empty-title">{t("shell.search.emptyHeading")}</h2>
							<p className="bhq-srch-empty-body">{t("shell.search.emptyQuery")}</p>
						</BridgePanel>
					) : showEmptyResults ? (
						<BridgePanel
							className="bhq-srch-empty"
							faceClassName="bhq-srch-empty-face"
							data-testid="search-empty-results"
						>
							<Search className="size-icon-display text-muted-foreground" aria-hidden="true" />
							<h2 className="bhq-srch-empty-title">
								{t("shell.search.emptyTitle", { query: trimmedInput })}
							</h2>
							<p className="bhq-srch-empty-body">{t("shell.search.emptyBody")}</p>
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="search-empty-clear"
								onClick={() => {
									updateQuery("");
									inputRef.current?.focus();
								}}
							>
								{t("shell.search.clearSearch")}
							</Button>
						</BridgePanel>
					) : (
						<div role="region" aria-label={t("shell.search.listAria")} data-testid="search-results-groups">
							{visibleSections.map((section) => (
								<section key={section.id} data-search-section={section.id}>
									<h2 className="bhq-srch-section-label">
										<span>{section.label}</span>
										<span className="bhq-srch-section-count">{section.items.length}</span>
									</h2>
									<BridgePanel faceClassName="bhq-srch-list">
										{section.items.map((item) => renderRow(item))}
									</BridgePanel>
								</section>
							))}
						</div>
					)}
				</div>
			</div>
		</main>
	);
}

function ProjectResultRow({
	item,
	query,
	active,
	onHover,
	onOpen,
}: {
	item: SearchProjectHit;
	query: string;
	active: boolean;
	onHover: () => void;
	onOpen: () => void;
}) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			className="bhq-srch-row"
			data-search-row={item.id}
			data-active={active ? "true" : undefined}
			onMouseEnter={onHover}
			onFocus={onHover}
			onClick={onOpen}
		>
			<span className="bhq-srch-who" aria-hidden="true">
				<FolderGit2 className="size-icon-md" aria-hidden="true" />
			</span>
			<div className="bhq-srch-tx">
				<div className="bhq-srch-title">
					<HighlightedText segments={splitQueryHighlights(item.name, query)} />
				</div>
				{item.path ? <div className="bhq-srch-sub">{item.path}</div> : null}
			</div>
			<span className="bhq-srch-rt">
				<span className="bhq-srch-age">
					{t("shell.project.readoutSessions", { count: item.sessionCount })}
				</span>
			</span>
		</button>
	);
}

function SessionResultRow({
	item,
	query,
	active,
	nowMs,
	onHover,
	onOpen,
}: {
	item: SearchSessionHit;
	query: string;
	active: boolean;
	nowMs: number;
	onHover: () => void;
	onOpen: () => void;
}) {
	const age = formatArchiveAge(item.updatedAt, nowMs);
	return (
		<button
			type="button"
			className="bhq-srch-row"
			data-search-row={item.id}
			data-active={active ? "true" : undefined}
			onMouseEnter={onHover}
			onFocus={onHover}
			onClick={onOpen}
		>
			<AgentAvatar provider={item.provider ?? ""} className="size-icon-md shrink-0" />
			<div className="bhq-srch-tx">
				<div className="bhq-srch-title">
					<HighlightedText segments={splitQueryHighlights(item.title, query)} />
				</div>
				<div className="bhq-srch-sub">{item.subtitle}</div>
			</div>
			<span className="bhq-srch-rt">
				<SessionStatusBadge tone={item.statusTone} />
				{age ? <span className="bhq-srch-age">{age}</span> : null}
			</span>
		</button>
	);
}

function ChatResultRow({
	item,
	query,
	active,
	nowMs,
	onHover,
	onOpen,
}: {
	item: SearchChatHit;
	query: string;
	active: boolean;
	nowMs: number;
	onHover: () => void;
	onOpen: () => void;
}) {
	const age = formatArchiveAge(item.createdAt, nowMs);
	const segments =
		item.highlights.length > 0
			? splitHighlightSegments(item.snippet, item.highlights)
			: splitQueryHighlights(item.snippet, query);
	return (
		<button
			type="button"
			className="bhq-srch-row bhq-srch-row--one"
			data-search-row={item.id}
			data-active={active ? "true" : undefined}
			onMouseEnter={onHover}
			onFocus={onHover}
			onClick={onOpen}
		>
			<span className="bhq-srch-who" aria-hidden="true">
				{item.isUser ? (
					<MessageSquare className="size-icon-md" aria-hidden="true" />
				) : (
					<MessageSquareDot className="size-icon-md" aria-hidden="true" />
				)}
			</span>
			<span className="bhq-srch-src">
				<span className="bhq-srch-src-title">{item.sessionTitle}</span>
				<span className="bhq-srch-src-speaker">{item.speaker}</span>
			</span>
			<div className="bhq-srch-tx">
				<div className="bhq-srch-snippet">
					<HighlightedText segments={segments} />
				</div>
			</div>
			{age ? <span className="bhq-srch-age">{age}</span> : null}
		</button>
	);
}

function FileResultRow({
	item,
	query,
	active,
	onHover,
	onOpen,
}: {
	item: SearchFileHit;
	query: string;
	active: boolean;
	onHover: () => void;
	onOpen: () => void;
}) {
	const segments =
		item.highlights.length > 0
			? splitHighlightSegments(item.code, item.highlights)
			: splitQueryHighlights(item.code, query);
	return (
		<button
			type="button"
			className="bhq-srch-row bhq-srch-row--one"
			data-search-row={item.id}
			data-active={active ? "true" : undefined}
			onMouseEnter={onHover}
			onFocus={onHover}
			onClick={onOpen}
		>
			<span className="bhq-srch-who" aria-hidden="true">
				<FileCode2 className="size-icon-md" aria-hidden="true" />
			</span>
			<span className="bhq-srch-fp">
				{item.directory ? <span className="bhq-srch-fp-muted">{item.directory}</span> : null}
				<span>{item.basename}</span>
				{item.line ? <span className="bhq-srch-fp-muted">{`:${item.line}`}</span> : null}
			</span>
			<div className="bhq-srch-tx">
				<div className="bhq-srch-code">
					<HighlightedText segments={segments} />
				</div>
			</div>
			<span className="bhq-srch-age">{item.projectName}</span>
		</button>
	);
}

