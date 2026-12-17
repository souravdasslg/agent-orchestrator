// Fork addition (Shell). Bridge Artifacts gallery and list page: Recently opened
// and Library sections, project/type/sort filters, preview modal, and Cloud Share hidden.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowDownUp,
	File,
	Folder,
	LayoutGrid,
	List,
	Loader2,
	Pin,
	Plus,
	Search,
} from "@/components/app-icons";
import { useAllArtifacts } from "../../hooks/useAllArtifacts";
import { useCreateArtifactSession } from "../../hooks/useCreateArtifactSession";
import { projectAvatarKey, useProjectAvatars } from "../../hooks/useProjectAvatars";
import { useStartSessionFromArtifact } from "../../hooks/useStartSessionFromArtifact";
import {
	ARTIFACT_TYPES,
	SHARED_WITH_ME_GROUP_ID,
	artifactKey,
	filterArtifactGroups,
	type ArtifactGroup,
	type ArtifactRow,
	type ArtifactType,
} from "../../lib/artifacts";
import { fileMediaKind } from "../../lib/file-media";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { LOCAL_HOST } from "../../lib/hosts";
import { useNavigateToSession } from "../../lib/navigate-to-session";
import { readOpenedArtifacts, recordArtifactOpened } from "../../lib/opened-artifacts";
import { usePageEscape } from "../../lib/shell/page-escape";
import { SHELL_FLAGS } from "../../lib/shell/shell-flags";
import { useArtifactsViewStore, type ArtifactSort } from "../../stores/artifacts-view-store";
import { useUiStore } from "../../stores/ui-store";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import { DeferredArtifactActionsMenu } from "../ArtifactActionsMenu";
import { artifactFileIcon } from "../artifact-file-icon";
import { ArtifactPreviewModal } from "../ArtifactPreviewModal";
import { ArtifactSnapshotThumbnail } from "../ArtifactSnapshotThumbnail";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { ProjectIcon } from "../ProjectIcon";
import { Button } from "../ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import "./lists.css";

const ALL_VALUE = "__all__";
const MAX_RECENT_GALLERY = 5;
const MAX_RECENT_LIST = 2;
const MAX_LIVE_PREVIEWS = 4;

interface ArtifactCardItem {
	row: ArtifactRow;
	projectName: string;
	pinned: boolean;
}

export function ShellArtifactsPage() {
	const { t } = useTranslation();
	const hideCloud = !SHELL_FLAGS.showAccountAndSignIn;
	const { groups: rawGroups, workspaceQuery, workspaces: rawWorkspaces } = useAllArtifacts();

	const [query, setQuery] = useState("");
	const [projectFilter, setProjectFilter] = useState(ALL_VALUE);
	const [typeFilter, setTypeFilter] = useState<string>(ALL_VALUE);
	const [preview, setPreview] = useState<{ row: ArtifactRow; projectName: string } | null>(null);
	const [openedMap, setOpenedMap] = useState<ReadonlyMap<string, number>>(() => readOpenedArtifacts());

	const view = useArtifactsViewStore((state) => state.view);
	const setView = useArtifactsViewStore((state) => state.setView);
	const sort = useArtifactsViewStore((state) => state.sort);
	const setSort = useArtifactsViewStore((state) => state.setSort);
	const pinnedArtifactIds = useArtifactsViewStore((state) => state.pinnedArtifactIds);
	const togglePinnedArtifact = useArtifactsViewStore((state) => state.togglePinnedArtifact);
	const openArtifactRequest = useArtifactsViewStore((state) => state.openArtifact);

	const createArtifact = useCreateArtifactSession();
	const requestWorkspaceFileOpen = useUiStore((state) => state.requestWorkspaceFileOpen);
	const navigateToSession = useNavigateToSession();
	const startSession = useStartSessionFromArtifact();
	const openGlobalSettings = useUiStore((state) => state.openGlobalSettings);

	usePageEscape();

	const scratchpadName = t("standalone.workspaceName");

	// Filter out Cloud / Shared-with-me / remote host artifacts.
	const groups = useMemo<ArtifactGroup[]>(() => {
		const filtered: ArtifactGroup[] = [];
		for (const group of rawGroups) {
			if (hideCloud && (group.cloud || group.id === SHARED_WITH_ME_GROUP_ID)) continue;
			if (group.hostId) continue;
			const rows = group.rows.filter(
				(row) => (!hideCloud || (!row.cloud && !row.shared)) && !row.hostId,
			);
			if (rows.length > 0) filtered.push({ ...group, rows });
		}
		return filtered;
	}, [rawGroups, hideCloud]);

	const localWorkspaces = useMemo<readonly WorkspaceSummary[]>(() => {
		return (rawWorkspaces ?? []).filter(
			(ws) => (!hideCloud || ws.kind !== CLOUD_PROJECT_KIND) && !ws.hostId,
		);
	}, [rawWorkspaces, hideCloud]);

	useEffect(() => {
		if (!openArtifactRequest) return;
		if (hideCloud && (openArtifactRequest.row.cloud || openArtifactRequest.row.shared)) {
			useArtifactsViewStore.getState().requestOpenArtifact(null);
			return;
		}
		setPreview(openArtifactRequest);
		useArtifactsViewStore.getState().requestOpenArtifact(null);
	}, [openArtifactRequest, hideCloud]);

	const previewKey = preview ? artifactKey(preview.row) : undefined;
	useEffect(() => {
		if (!previewKey) return;
		recordArtifactOpened(previewKey);
		setOpenedMap(readOpenedArtifacts());
	}, [previewKey]);

	const previewRow = useMemo(() => {
		if (!preview) return null;
		const key = artifactKey(preview.row);
		return groups.flatMap((group) => group.rows).find((row) => artifactKey(row) === key) ?? preview.row;
	}, [groups, preview]);

	const projectNameOf = useCallback(
		(group: ArtifactGroup) => (group.isScratchpad ? scratchpadName : group.name),
		[scratchpadName],
	);

	const totalFiles = useMemo(
		() => groups.reduce((sum, group) => sum + group.rows.length, 0),
		[groups],
	);

	const newestUpdatedAt = useMemo(() => {
		let bestMs = 0;
		let bestIso: string | undefined;
		for (const group of groups) {
			for (const row of group.rows) {
				const ms = Date.parse(row.updatedAt) || 0;
				if (ms > bestMs) {
					bestMs = ms;
					bestIso = row.updatedAt;
				}
			}
		}
		return bestIso;
	}, [groups]);

	const nowMs = useClockNowMs(totalFiles > 0, 60_000);

	const filters = useMemo(
		() => ({
			query,
			projectIds: projectFilter === ALL_VALUE ? [] : [projectFilter],
			types: typeFilter === ALL_VALUE ? [] : [typeFilter as ArtifactType],
		}),
		[query, projectFilter, typeFilter],
	);

	const visibleGroups = useMemo(
		() => filterArtifactGroups(groups, filters, scratchpadName),
		[groups, filters, scratchpadName],
	);

	const cards = useMemo<ArtifactCardItem[]>(() => {
		const pinnedSet = new Set(pinnedArtifactIds);
		return visibleGroups
			.flatMap((group) =>
				group.rows.map((row) => ({
					row,
					projectName: projectNameOf(group),
					pinned: pinnedSet.has(artifactKey(row)),
				})),
			)
			.sort(
				(left, right) =>
					Number(right.pinned) - Number(left.pinned) ||
					(sort === "name"
						? left.row.name.localeCompare(right.row.name)
						: (Date.parse(right.row.updatedAt) || 0) - (Date.parse(left.row.updatedAt) || 0)),
			);
	}, [visibleGroups, pinnedArtifactIds, projectNameOf, sort]);

	const isFiltering = query.trim() !== "" || projectFilter !== ALL_VALUE || typeFilter !== ALL_VALUE;
	const showSections = !isFiltering && cards.length > 0;

	const { recentCards, libraryCards } = useMemo(() => {
		if (!showSections) return { recentCards: [] as ArtifactCardItem[], libraryCards: cards };
		const cap = view === "gallery" ? MAX_RECENT_GALLERY : MAX_RECENT_LIST;
		const scored = cards.map((card) => {
			const openedMs = openedMap.get(artifactKey(card.row)) ?? 0;
			const updatedMs = Date.parse(card.row.updatedAt) || 0;
			return { card, openedMs, updatedMs };
		});
		const recent = [...scored]
			.sort((a, b) => {
				if ((a.openedMs > 0) !== (b.openedMs > 0)) return a.openedMs > 0 ? -1 : 1;
				if (a.openedMs !== b.openedMs) return b.openedMs - a.openedMs;
				return b.updatedMs - a.updatedMs;
			})
			.slice(0, cap)
			.map((entry) => entry.card);
		const recentKeySet = new Set(recent.map((card) => artifactKey(card.row)));
		const remainder = cards.filter((card) => !recentKeySet.has(artifactKey(card.row)));
		return {
			recentCards: recent,
			libraryCards: remainder.length > 0 ? remainder : cards,
		};
	}, [showSections, cards, view, openedMap]);

	const livePreviews = useMemo(() => {
		const live = new Set<string>();
		for (const { row } of cards) {
			if (live.size >= MAX_LIVE_PREVIEWS) break;
			const page = row.kind === "html" && Boolean(row.rawUrl && row.inlineUrl);
			const pdf = /\.pdf$/i.test(row.path) && Boolean(row.rawUrl);
			const video = fileMediaKind(row.path) === "video" && Boolean(row.rawUrl);
			if (page || pdf || video) live.add(artifactKey(row));
		}
		return live;
	}, [cards]);

	const openPreview = useCallback((row: ArtifactRow, projectName: string) => {
		setPreview({ row, projectName });
	}, []);

	const openInSession = useCallback(
		(row: ArtifactRow) => {
			if (row.kept) {
				void startSession(row);
				return;
			}
			requestWorkspaceFileOpen(row.sessionId, row.path, row.hostId, "artifact");
			navigateToSession(row.projectId, row.sessionId, row.hostId ?? LOCAL_HOST);
		},
		[navigateToSession, requestWorkspaceFileOpen, startSession],
	);

	const clearFilters = () => {
		setQuery("");
		setProjectFilter(ALL_VALUE);
		setTypeFilter(ALL_VALUE);
	};

	const readout = useMemo(() => {
		const parts = [t("shell.lists.artifacts.readoutFiles", { count: totalFiles })];
		if (groups.length > 0) {
			parts.push(t("shell.lists.artifacts.readoutProjects", { count: groups.length }));
		}
		if (newestUpdatedAt) {
			parts.push(
				t("shell.lists.artifacts.readoutNewest", { age: formatTimeTerse(newestUpdatedAt, nowMs) }),
			);
		}
		return parts.join(" · ");
	}, [totalFiles, groups.length, newestUpdatedAt, nowMs, t]);

	const renderActionsMenu = (row: ArtifactRow, id: string, pinned: boolean) =>
		row.bundle ? null : (
			<DeferredArtifactActionsMenu
				artifact={row}
				hostId={row.hostId}
				iconOnly
				onOpenInSession={() => openInSession(row)}
				onTogglePin={() => togglePinnedArtifact(id)}
				pinned={pinned}
				session={{ id: row.sessionId, cloud: undefined }}
				startsSession={Boolean(row.kept)}
			/>
		);

	const renderCards = (items: readonly ArtifactCardItem[], label: string) => {
		if (view === "list") {
			return (
				<BridgePanel faceClassName="bhq-list-panel-in">
					<ul aria-label={label} className="bhq-art-list" role="list">
						{items.map(({ row, projectName, pinned }) => {
							const KindIcon = artifactFileIcon(row);
							const id = artifactKey(row);
							return (
								<li className="bhq-art-list-row" data-testid="artifact-card" key={id}>
									<button
										className="bhq-art-list-trigger"
										onClick={() => openPreview(row, projectName)}
										type="button"
									>
										<KindIcon aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
										{pinned ? (
											<Pin aria-hidden="true" className="size-icon-xs shrink-0 text-passive" />
										) : null}
										<span className="min-w-0 truncate text-control font-medium text-foreground">
											{row.name}
										</span>
										<span className="min-w-0 truncate text-xs text-muted-foreground">
											{row.sessionTitle ? `${projectName} · ${row.sessionTitle}` : projectName}
										</span>
									</button>
									<time className="bhq-art-age" dateTime={row.updatedAt}>
										{formatTimeTerse(row.updatedAt, nowMs)}
									</time>
									{renderActionsMenu(row, id, pinned)}
								</li>
							);
						})}
					</ul>
				</BridgePanel>
			);
		}

		return (
			<ul aria-label={label} className="bhq-art-grid" role="list">
				{items.map(({ row, projectName, pinned }) => {
					const KindIcon = artifactFileIcon(row);
					const id = artifactKey(row);
					const actions = renderActionsMenu(row, id, pinned);
					return (
						<li key={id}>
							<BridgePanel className="bhq-art-card" data-testid="artifact-card">
								<button
									className="bhq-art-card-btn"
									onClick={() => openPreview(row, projectName)}
									type="button"
								>
									<div className="bhq-art-thumb">
										<ArtifactSnapshotThumbnail
											key={`${row.rawUrl}:${row.inlineUrl}:${row.updatedAt}`}
											panelVisible
											previewLive={livePreviews.has(id)}
											row={row}
										/>
										<span aria-hidden="true" className="bhq-art-type-badge">
											<KindIcon className="size-icon-xs" />
										</span>
									</div>
									<div className="bhq-art-cap">
										<span className="bhq-art-name">{row.name}</span>
										<div className="bhq-art-sub">
											<span className="bhq-art-context">
												{row.sessionTitle ? `${projectName} · ${row.sessionTitle}` : projectName}
											</span>
											<time className="bhq-art-age" dateTime={row.updatedAt}>
												{formatTimeTerse(row.updatedAt, nowMs)}
											</time>
										</div>
									</div>
								</button>
								{actions ? <div className="bhq-art-card-menu">{actions}</div> : null}
							</BridgePanel>
						</li>
					);
				})}
			</ul>
		);
	};

	return (
		<div className="bhq-list-page" data-testid="artifacts-view">
			<BridgeHorizon />
			<main className="bhq-list-scroll">
				<div className="bhq-list-col bhq-list-col--artifacts">
					<header className="bhq-list-hd">
						<h1>{t("artifacts.title")}</h1>
						<p data-bhq-readout="" data-testid="artifacts-readout">
							{readout}
						</p>
					</header>

					<div className="bhq-list-toolbar">
						<div className="bhq-list-search">
							<Search aria-hidden="true" className="bhq-list-search-icon size-icon-sm" />
							<Input
								aria-label={t("artifacts.search")}
								className="bhq-list-search-input"
								onChange={(event) => setQuery(event.target.value)}
								placeholder={t("artifacts.search")}
								type="search"
								value={query}
							/>
						</div>

						{groups.length > 0 ? (
							<Select value={projectFilter} onValueChange={setProjectFilter}>
								<SelectTrigger
									aria-label={t("shell.lists.artifacts.projectFilter")}
									className="w-[160px]"
									data-testid="artifacts-project-filter"
								>
									<span className="inline-flex min-w-0 items-center gap-1.5">
										<Folder aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
										<SelectValue />
									</span>
								</SelectTrigger>
								<SelectContent align="start">
									<SelectItem value={ALL_VALUE}>{t("artifacts.allProjects")}</SelectItem>
									{groups.map((group) => (
										<SelectItem key={group.id} value={group.id}>
											{projectNameOf(group)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						) : null}

						{totalFiles > 0 ? (
							<Select value={typeFilter} onValueChange={setTypeFilter}>
								<SelectTrigger
									aria-label={t("shell.lists.artifacts.typeFilter")}
									className="w-[132px]"
									data-testid="artifacts-type-filter"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent align="start">
									<SelectItem value={ALL_VALUE}>{t("artifacts.allTypes")}</SelectItem>
									{ARTIFACT_TYPES.map((value) => (
										<SelectItem key={value} value={value}>
											{t(`artifacts.type.${value}`)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						) : null}

						<span className="bhq-list-toolbar-spacer" />

						{totalFiles > 0 ? (
							<>
								<Select value={sort} onValueChange={(value) => setSort(value as ArtifactSort)}>
									<SelectTrigger
										aria-label={t("shell.lists.artifacts.sortFilter")}
										className="w-[152px]"
										data-testid="artifacts-sort"
									>
										<span className="inline-flex min-w-0 items-center gap-1.5">
											<ArrowDownUp aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
											<SelectValue />
										</span>
									</SelectTrigger>
									<SelectContent align="end">
										<SelectItem value="updated">{t("artifacts.sort.updated")}</SelectItem>
										<SelectItem value="name">{t("artifacts.sort.name")}</SelectItem>
									</SelectContent>
								</Select>

								<div
									aria-label={t("shell.lists.artifacts.viewMode")}
									className="bhq-list-seg"
									role="group"
								>
									<button
										aria-label={t("artifacts.galleryView")}
										aria-pressed={view === "gallery"}
										className="bhq-list-seg-btn bhq-list-seg-btn--icon"
										data-active={view === "gallery" ? "true" : undefined}
										onClick={() => setView("gallery")}
										type="button"
									>
										<LayoutGrid aria-hidden="true" className="size-icon-sm" />
									</button>
									<button
										aria-label={t("artifacts.listView")}
										aria-pressed={view === "list"}
										className="bhq-list-seg-btn bhq-list-seg-btn--icon"
										data-active={view === "list" ? "true" : undefined}
										onClick={() => setView("list")}
										type="button"
									>
										<List aria-hidden="true" className="size-icon-sm" />
									</button>
								</div>
							</>
						) : null}

						<NewLocalArtifactMenu
							agentReady={createArtifact.agentReady}
							create={createArtifact.create}
							pending={createArtifact.pending}
							workspaces={localWorkspaces}
						/>
					</div>

					{workspaceQuery.isLoading ? (
						<BridgePanel className="mt-4">
							<div className="bhq-list-empty">
								<p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
									<Loader2 aria-hidden="true" className="size-icon-sm animate-spin motion-reduce:animate-none" />
									{t("artifacts.loading")}
								</p>
							</div>
						</BridgePanel>
					) : workspaceQuery.error ? (
						<BridgePanel className="mt-4" tone="hot">
							<div className="bhq-list-alert">
								<p className="m-0" role="alert">
									{workspaceQuery.error.message}
								</p>
							</div>
						</BridgePanel>
					) : totalFiles === 0 ? (
						<BridgePanel className="mt-4">
							<div className="bhq-list-empty">
								{createArtifact.agentReady ? (
									<>
										<p className="m-0 text-control font-medium text-foreground">
											{t("artifacts.empty.title")}
										</p>
										<p className="m-0 max-w-80 text-xs text-muted-foreground">
											{t("artifacts.empty.description")}
										</p>
									</>
								) : (
									<>
										<p className="m-0 text-control font-medium text-foreground">
											{t("artifacts.noAgent.title")}
										</p>
										<p className="m-0 max-w-80 text-xs text-muted-foreground">
											{t("artifacts.noAgent.description")}
										</p>
										<Button
											onClick={() => openGlobalSettings("harness")}
											size="sm"
											type="button"
											variant="secondary"
										>
											{t("artifacts.noAgent.action")}
										</Button>
									</>
								)}
							</div>
						</BridgePanel>
					) : cards.length === 0 ? (
						<BridgePanel className="mt-4">
							<div className="bhq-list-empty">
								<p className="m-0 text-control text-foreground">{t("artifacts.noMatches")}</p>
								<Button onClick={clearFilters} size="sm" type="button" variant="quiet">
									{t("artifacts.clearFilters")}
								</Button>
							</div>
						</BridgePanel>
					) : showSections ? (
						<>
							<section aria-labelledby="artifacts-recent-heading" data-testid="artifacts-recent-section">
								<div className="bhq-list-section-head">
									<h2 className="m-0" data-bhq-section-label="" id="artifacts-recent-heading">
										<span>{t("artifacts.recentlyOpened.title")}</span>
										<span className="bhq-list-section-count">{recentCards.length}</span>
									</h2>
								</div>
								{renderCards(recentCards, t("artifacts.recentlyOpened.title"))}
							</section>

							<section aria-labelledby="artifacts-library-heading" data-testid="artifacts-library-section">
								<div className="bhq-list-section-head">
									<h2 className="m-0" data-bhq-section-label="" id="artifacts-library-heading">
										<span>{t("artifacts.library.title")}</span>
										<span className="bhq-list-section-count">{libraryCards.length}</span>
									</h2>
								</div>
								{renderCards(libraryCards, t("artifacts.library.title"))}
							</section>
						</>
					) : (
						<section aria-label={t("artifacts.title")} className="mt-5">
							{renderCards(cards, t("artifacts.title"))}
						</section>
					)}
				</div>
			</main>

			<ArtifactPreviewModal
				artifact={previewRow}
				onClose={() => setPreview(null)}
				projectName={preview?.projectName ?? ""}
			/>
		</div>
	);
}

function NewLocalArtifactMenu({
	workspaces,
	create,
	pending,
	agentReady,
}: {
	workspaces: readonly WorkspaceSummary[];
	create: (projectId?: string) => Promise<void>;
	pending: boolean;
	agentReady: boolean;
}) {
	const { t } = useTranslation();
	const projectAvatars = useProjectAvatars(workspaces);
	const projects = workspaces.filter(
		(ws) =>
			ws.id !== STANDALONE_WORKSPACE_ID &&
			!ws.hostId &&
			ws.kind !== CLOUD_PROJECT_KIND,
	);

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					aria-busy={pending}
					data-testid="artifacts-new"
					disabled={pending || !agentReady}
					size="sm"
					type="button"
					variant="primary"
				>
					{pending ? (
						<Loader2 aria-hidden="true" className="size-icon-sm animate-spin motion-reduce:animate-none" />
					) : (
						<Plus aria-hidden="true" className="size-icon-sm" />
					)}
					{pending ? t("artifacts.creating") : t("artifacts.new")}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-52">
				<DropdownMenuItem onSelect={() => void create()}>
					<File aria-hidden="true" className="size-icon-sm" />
					{t("standalone.workspaceName")}
				</DropdownMenuItem>
				{projects.length > 0 ? <DropdownMenuSeparator /> : null}
				{projects.map((project) => (
					<DropdownMenuItem key={project.id} onSelect={() => void create(project.id)}>
						<span aria-hidden="true" className="inline-flex size-icon-sm shrink-0 items-center justify-center">
							<ProjectIcon
								avatarUrl={projectAvatars.get(projectAvatarKey(project))}
								expanded={false}
								name={project.name}
								seed={project.path || project.id}
							/>
						</span>
						<span className="truncate">{project.name}</span>
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
