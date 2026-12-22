// Fork addition (Map): main chrome shell for the Map screen (main window and popped-out window).
import {
	Box,
	ChevronDown,
	Database,
	GitBranch,
	GitCommitHorizontal as GitCommit,
	Layers,
	LogOut,
	PanelBottomClose,
	PictureInPicture2,
	Pin,
	Route as RouteIcon,
	Search,
} from "../app-icons";
import { useRouter } from "@tanstack/react-router";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { MAP_SEARCH_SHORTCUT_ID } from "../../../shared/fork-shortcuts";
import { useAppShortcut } from "../../hooks/useAppShortcut";
import { useCrewJobs, useCrewMembers } from "../../hooks/useCrew";
import { apiErrorMessage } from "../../lib/api-client";
import { crewEnabled } from "../../lib/crew/crew-flag";
import { isOpenJob } from "../../lib/crew/crew-jobs";
import { useCodemapChanges, useCodemapCrewOverlay, useCodemapData, useCodemapGroup, useCodemapLiveEvents, useCodemapNode, useCodemapOverview, useCodemapRebuild, useCodemapTrace, useCodemapUpdateRules } from "../../lib/map/map-hooks";
import { mapBridge, useMapWindow } from "../../lib/map/map-window";
import { isEditableElement, isManagedOverlayOpen, usePageEscape } from "../../lib/shell/page-escape";
import { CrewFaceStack } from "../crew/CrewFace";
import { useShortcutLabel } from "../shell/ShellStrip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { MapChanges } from "./MapChanges";
import { MapCrew } from "./MapCrew";
import { MapData } from "./MapData";
import { MapFocus } from "./MapFocus";
import { MapHolo } from "./MapHolo";
import { MapInspector, mergeUserLayerRule } from "./MapInspector";
import { MapOverview } from "./MapOverview";
import { MapPackages } from "./MapPackages";
import { MapSearch } from "./MapSearch";
import { MapBuildingState } from "./MapStates";
import { MapTrace } from "./MapTrace";
import "./map.css";

export type MapTab = "overview" | "trace" | "data" | "changes";

export interface MapShellProps {
	projectId: string;
	mode: "main" | "window";
	embeddedInShell?: boolean;
	onExit?: () => void;
	onOpenRoom?: (jobId?: string) => void;
	initialTab?: MapTab;
	initialHolo?: boolean;
	initialSearchOpen?: boolean;
	initialGroup?: string | null;
	initialNode?: string | null;
	initialCrewJobId?: string | null;
	children?: (ctx: MapShellRenderContext) => ReactNode;
}

export interface MapShellRenderContext {
	projectId: string;
	checkout?: string;
	tab: MapTab;
	setTab: (tab: MapTab) => void;
	holo: boolean;
	setHolo: (on: boolean) => void;
	searchOpen: boolean;
	setSearchOpen: (open: boolean) => void;
	selectedGroup: string | null;
	setSelectedGroup: (g: string | null) => void;
	drilledGroup: string | null;
	setDrilledGroup: (g: string | null) => void;
	focusedNode: string | null;
	setFocusedNode: (n: string | null) => void;
	traceFrom: string;
	setTraceFrom: (from: string) => void;
	crewJobId: string | null;
	setCrewJobId: (id: string | null) => void;
	openFile: (filePath: string, line?: number) => void;
	openRoom: (jobId?: string) => void;
}

const KEY_HINT_ESC = "esc";

export interface MapErrorBoundaryProps {
	children: ReactNode;
	onReset?: () => void;
	resetTitle?: string;
	resetLabel?: string;
}

interface MapErrorBoundaryState {
	error: Error | null;
}

/** Explicit loading or error surface for a Map tab so it never silently falls back to Overview. */
function MapTabPendingState({ error }: { error: unknown }) {
	const msg = error instanceof Error ? error.message : error ? String(error) : null;
	return (
		<div className="map-canvas full-width" data-testid={msg ? "map-tab-error" : "map-tab-loading"}>
			<div
				style={{
					position: "absolute",
					left: "50%",
					top: "45%",
					transform: "translate(-50%, -50%)",
					padding: "12px 16px",
					borderRadius: 10,
					background: "var(--map-bg-card)",
					border: "1px solid var(--map-border-card)",
					color: msg ? "var(--map-upward)" : "var(--map-text-canvas-secondary)",
					fontSize: 12.5,
				}}
			>
				{msg ?? "…"}
			</div>
		</div>
	);
}

function MapMessageCard({
	width,
	title,
	message,
	messageColor,
	children,
}: {
	width: number;
	title: string;
	message: string;
	messageColor: string;
	children: ReactNode;
}) {
	return (
		<div
			style={{
				position: "absolute",
				left: "50%",
				top: "42%",
				transform: "translate(-50%, -50%)",
				width,
				maxWidth: "calc(100% - 32px)",
				padding: "18px 20px",
				borderRadius: 12,
				background: "var(--map-bg-card)",
				border: "1px solid var(--map-border-card)",
				boxShadow: "var(--map-shadow-card)",
				display: "flex",
				flexDirection: "column",
				gap: 12,
			}}
		>
			<b style={{ fontSize: 14, color: "var(--map-text-canvas-primary)" }}>{title}</b>
			<small style={{ fontSize: 12, lineHeight: 1.45, color: messageColor }}>{message}</small>
			<div style={{ display: "flex", gap: 8 }}>{children}</div>
		</div>
	);
}

/** Isolates unexpected render errors inside Map subviews so the host window never blanks. */
export class MapErrorBoundary extends Component<MapErrorBoundaryProps, MapErrorBoundaryState> {
	override state: MapErrorBoundaryState = { error: null };

	static getDerivedStateFromError(error: Error): MapErrorBoundaryState {
		return { error };
	}

	override componentDidCatch(_error: Error, _info: ErrorInfo) {
		// Rendered safely by fallback UI below.
	}

	private handleReset = () => {
		this.props.onReset?.();
		this.setState({ error: null });
	};

	override render() {
		if (this.state.error) {
			return (
				<div className="map-canvas full-width" data-testid="map-error-boundary">
					<MapMessageCard
						width={400}
						title={this.props.resetTitle ?? "The map hit an error"}
						message={this.state.error.message}
						messageColor="var(--map-text-canvas-secondary)"
					>
						<button type="button" className="map-btn pri" data-testid="map-error-reset" onClick={this.handleReset}>
							{this.props.resetLabel ?? "Reset view"}
						</button>
					</MapMessageCard>
				</div>
			);
		}
		return this.props.children;
	}
}

export function MapShell({
	projectId,
	mode,
	embeddedInShell = false,
	onExit,
	onOpenRoom,
	initialTab = "overview",
	initialHolo = false,
	initialSearchOpen = false,
	initialGroup = null,
	initialNode = null,
	initialCrewJobId = null,
	children,
}: MapShellProps) {
	const { t } = useTranslation();
	const [tab, setTab] = useState<MapTab>(initialTab);
	const [holo, setHolo] = useState(initialHolo);
	const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
	const [selectedGroup, setSelectedGroup] = useState<string | null>(initialGroup);
	const [drilledGroup, setDrilledGroup] = useState<string | null>(null);
	const [focusedNode, setFocusedNode] = useState<string | null>(initialNode);
	const [traceFrom, setTraceFrom] = useState("");
	const [selectedTable, setSelectedTable] = useState<string | null>(null);
	const [crewJobId, setCrewJobId] = useState<string | null>(initialCrewJobId);
	const [openError, setOpenError] = useState<string | null>(null);
	const openErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(
		() => () => {
			if (openErrorTimerRef.current) clearTimeout(openErrorTimerRef.current);
		},
		[],
	);

	const mapWin = useMapWindow();
	const bridge = mapBridge();
	const crewFeatureOn = embeddedInShell && crewEnabled();
	const crewJobs = useCrewJobs(projectId, crewFeatureOn).data ?? [];
	const crewMembers = useCrewMembers(projectId, crewFeatureOn).data ?? [];
	const visibleCrewJobs = useMemo(() => {
		const open = crewJobs.filter(isOpenJob);
		return open.length > 0 ? open : crewJobs.slice(0, 5);
	}, [crewJobs]);
	const activeCrewJob = useMemo(
		() => (crewJobId ? crewJobs.find((j) => j.id === crewJobId) : undefined),
		[crewJobId, crewJobs],
	);
	const crewCheckout = activeCrewJob?.ownerSessionId || undefined;

	const overview = useCodemapOverview(projectId);
	const groupQuery = useCodemapGroup(projectId, tab === "overview" && !focusedNode ? drilledGroup : null);
	const nodeQuery = useCodemapNode(projectId, tab === "overview" ? focusedNode : null);
	const dataQuery = useCodemapData(projectId, tab === "data");
	const traceQuery = useCodemapTrace(projectId, traceFrom, "", tab === "trace");
	const changesQuery = useCodemapChanges(projectId, "", tab === "changes" && !crewJobId);
	const crewOverlayQuery = useCodemapCrewOverlay(projectId, crewJobId, tab === "changes" && Boolean(crewJobId), crewCheckout);
	const updateRules = useCodemapUpdateRules(projectId);
	const rebuild = useCodemapRebuild(projectId);
	const liveEvent = useCodemapLiveEvents(projectId);
	const searchShortcutLabel = useShortcutLabel(MAP_SEARCH_SHORTCUT_ID, "⌘F", "Ctrl+F");

	const activeCheckout = tab === "changes" && crewJobId ? crewCheckout : undefined;

	const showOpenError = useCallback((message: string) => {
		if (openErrorTimerRef.current) clearTimeout(openErrorTimerRef.current);
		setOpenError(message);
		openErrorTimerRef.current = setTimeout(() => {
			openErrorTimerRef.current = null;
			setOpenError(null);
		}, 5000);
	}, []);

	const openFile = useCallback(
		(filePath: string, line?: number) => {
			if (!filePath || !bridge) return;
			setOpenError(null);
			void bridge
				.openFile({
					projectId,
					...(activeCheckout ? { checkout: activeCheckout } : {}),
					filePath,
					...(line ? { line } : {}),
				})
				.catch((err: unknown) => {
					showOpenError(apiErrorMessage(err, "Unable to open file in editor."));
				});
		},
		[activeCheckout, bridge, projectId, showOpenError],
	);

	const openRoom = useCallback(
		(jobId?: string) => {
			if (onOpenRoom) {
				onOpenRoom(jobId);
			} else if (bridge) {
				void bridge.openRoom({ projectId, ...(jobId ? { jobId } : {}) }).catch(() => undefined);
			}
		},
		[bridge, onOpenRoom, projectId],
	);

	const router = useRouter({ warn: false });

	// Local Map search uses Cmd/Ctrl+F from the keybindings store so Cmd/Ctrl+K always opens Command bar.
	useAppShortcut(
		MAP_SEARCH_SHORTCUT_ID,
		() => setSearchOpen((prev) => !prev),
		true,
		() => !isManagedOverlayOpen(),
	);

	// Keyboard shortcuts: Esc closes Map search first, 2 toggles Tilt.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (searchOpen && !e.defaultPrevented && !isManagedOverlayOpen()) {
					e.preventDefault();
					setSearchOpen(false);
				}
				return;
			}
			if (
				!isEditableElement(e.target) &&
				!isManagedOverlayOpen() &&
				!searchOpen &&
				!e.metaKey &&
				!e.ctrlKey &&
				!e.altKey &&
				e.key === "2"
			) {
				e.preventDefault();
				setTab("overview");
				setDrilledGroup(null);
				setFocusedNode(null);
				setHolo((prev) => !prev);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [searchOpen]);

	usePageEscape({
		enabled: mode === "main" || Boolean(focusedNode) || Boolean(drilledGroup),
		onDismissLayer: () => {
			if (focusedNode) {
				setFocusedNode(null);
				return true;
			}
			if (drilledGroup) {
				setDrilledGroup(null);
				return true;
			}
			return false;
		},
		onNavigateBack: mode === "main" ? (embeddedInShell ? (router ? undefined : onExit) : onExit) : () => undefined,
	});

	const projectName = overview.data?.projectName || projectId;
	const subRef =
		overview.data?.branch && overview.data?.commit
			? `${overview.data.branch} · ${overview.data.commit}`
			: overview.data?.branch || overview.data?.commit || "";

	const renderCtx: MapShellRenderContext = {
		projectId,
		tab,
		setTab,
		holo,
		setHolo,
		searchOpen,
		setSearchOpen,
		selectedGroup,
		setSelectedGroup,
		drilledGroup,
		setDrilledGroup,
		focusedNode,
		setFocusedNode,
		traceFrom,
		setTraceFrom,
		crewJobId,
		setCrewJobId,
		openFile,
		openRoom,
	};

	const screen = (
		<div className="map-root" data-testid="map-screen" data-map-mode={mode} data-map-embedded={embeddedInShell ? "true" : undefined}>
			<header className="map-top" data-testid="map-topbar">
				{!embeddedInShell ? (
					<button type="button" className="map-pill" data-testid="map-project-pill">
						<GitBranch size={13} strokeWidth={2.4} aria-hidden="true" />
						<span>{projectName}</span>
						{subRef ? <span className="sub">{subRef}</span> : null}
						<ChevronDown size={13} strokeWidth={2.4} aria-hidden="true" />
					</button>
				) : null}

				<nav className="map-seg" role="tablist" aria-label={t("map.tabs.label")}>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "overview"}
						data-active={tab === "overview"}
						data-testid="map-tab-overview"
						className="map-seg-btn"
						onClick={() => {
							setTab("overview");
							setDrilledGroup(null);
							setFocusedNode(null);
						}}
					>
						<Layers size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.tabs.overview")}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "trace"}
						data-active={tab === "trace"}
						data-testid="map-tab-trace"
						className="map-seg-btn"
						onClick={() => {
							setTab("trace");
							setHolo(false);
						}}
					>
						<RouteIcon size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.tabs.trace")}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "data"}
						data-active={tab === "data"}
						data-testid="map-tab-data"
						className="map-seg-btn"
						onClick={() => {
							setTab("data");
							setHolo(false);
						}}
					>
						<Database size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.tabs.data")}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "changes"}
						data-active={tab === "changes"}
						data-testid="map-tab-changes"
						className="map-seg-btn"
						onClick={() => {
							setTab("changes");
							setHolo(false);
						}}
					>
						<GitCommit size={13} strokeWidth={2.4} aria-hidden="true" />
						{t("map.tabs.changes")}
					</button>
				</nav>

				{embeddedInShell && visibleCrewJobs.length > 0 ? (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button
								type="button"
								className="map-crew-trigger"
								data-active={tab === "changes" && Boolean(crewJobId) ? "true" : undefined}
								data-testid="map-crew-session-trigger"
							>
								<CrewFaceStack members={crewMembers} max={3} />
								<span className="map-crew-trigger-label">
									{activeCrewJob ? activeCrewJob.title : t("map.actions.crewSession")}
								</span>
								<ChevronDown size={12} strokeWidth={2.4} aria-hidden="true" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start">
							{visibleCrewJobs.map((j) => (
								<DropdownMenuItem
									key={j.id}
									onSelect={() => {
										setCrewJobId(j.id);
										setTab("changes");
										setHolo(false);
									}}
								>
									{j.title}
								</DropdownMenuItem>
							))}
							{crewJobId ? (
								<>
									<DropdownMenuSeparator />
									<DropdownMenuItem
										onSelect={() => {
											setCrewJobId(null);
											setTab("overview");
										}}
									>
										{t("map.actions.allCode")}
									</DropdownMenuItem>
								</>
							) : null}
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}

				<span className="map-sp" />

				<button
					type="button"
					className="map-search-trigger"
					data-testid="map-search-trigger"
					onClick={() => setSearchOpen(true)}
				>
					<Search size={13} strokeWidth={2.4} aria-hidden="true" />
					<span>{t("map.search.placeholder")}</span>
					<kbd className="kb">{searchShortcutLabel}</kbd>
				</button>

				<button
					type="button"
					className="map-tbtn"
					data-testid="map-holo-toggle"
					data-active={holo}
					aria-pressed={holo}
					onClick={() => {
						setTab("overview");
						setDrilledGroup(null);
						setFocusedNode(null);
						setHolo((prev) => !prev);
					}}
				>
					<Box size={14} strokeWidth={2.4} aria-hidden="true" />
					{t("map.actions.holo")}
				</button>

				{mode === "window" ? (
					<>
						<button
							type="button"
							className="map-tbtn"
							data-testid="map-keep-on-top"
							data-active={mapWin.keepOnTop}
							aria-pressed={mapWin.keepOnTop}
							onClick={() => void bridge?.setKeepOnTop(!mapWin.keepOnTop)}
						>
							<Pin size={14} strokeWidth={2.4} aria-hidden="true" />
							{t("map.actions.keepOnTop")}
						</button>
						<button
							type="button"
							className="map-tbtn"
							data-testid="map-dock-back"
							onClick={() => void bridge?.dockBack()}
						>
							<PanelBottomClose size={14} strokeWidth={2.4} aria-hidden="true" />
							{t("map.actions.dockBack")}
						</button>
					</>
				) : (
					<>
						{bridge ? (
							<button
								type="button"
								className="map-tbtn"
								data-testid="map-pop-out"
								onClick={() => {
									void bridge.popOut(projectId);
									if (!embeddedInShell) onExit?.();
								}}
							>
								<PictureInPicture2 size={14} strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.popOut")}
							</button>
						) : null}
						{!embeddedInShell ? (
							<button type="button" className="map-tbtn" data-testid="map-exit" onClick={onExit}>
								<LogOut size={14} strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.exit")}
								<span className="map-kbd">{KEY_HINT_ESC}</span>
							</button>
						) : null}
					</>
				)}
			</header>

			<MapErrorBoundary
				resetTitle={t("map.states.errorTitle", "The map hit an error")}
				resetLabel={t("map.states.resetView", "Reset view")}
				onReset={() => {
					setTab("overview");
					setHolo(false);
					setDrilledGroup(null);
					setFocusedNode(null);
					setCrewJobId(null);
					setSearchOpen(false);
				}}
			>
				{children ? (
					children(renderCtx)
				) : overview.isError || overview.data?.status === "error" ? (
					<div className="map-canvas full-width" data-testid="map-state-error">
						<MapMessageCard
							width={420}
							title={t("map.states.errorTitle", "The map hit an error")}
							message={
								overview.data?.error ||
								overview.error?.message ||
								t("map.states.errorFallback", "Unable to build the codebase map.")
							}
							messageColor="var(--map-upward)"
						>
							<button
								type="button"
								className="map-btn pri"
								data-testid="map-error-retry"
								disabled={overview.isFetching}
								onClick={() => void overview.refetch()}
							>
								{t("map.states.retry", "Retry")}
							</button>
							<button
								type="button"
								className="map-btn"
								data-testid="map-error-rebuild"
								disabled={rebuild.isPending}
								onClick={() => rebuild.mutate()}
							>
								{t("map.states.rebuild", "Rebuild")}
							</button>
						</MapMessageCard>
					</div>
				) : !overview.data || overview.data.status === "building" ? (
					<MapBuildingState projectName={projectName} overview={overview.data} liveEvent={liveEvent} />
				) : (
					<>
						{tab === "changes" && crewJobId ? (
							crewOverlayQuery.data ? (
								<MapCrew
									overview={overview.data}
									crew={crewOverlayQuery.data}
									onShowDiff={() => setCrewJobId(null)}
									onOpenRoom={openRoom}
									onOpenFile={openFile}
								/>
							) : (
								<MapTabPendingState error={crewOverlayQuery.error} />
							)
						) : tab === "changes" ? (
							changesQuery.data ? (
								<MapChanges
									overview={overview.data}
									changes={changesQuery.data}
									availableCrewJobId={initialCrewJobId ?? visibleCrewJobs[0]?.id ?? null}
									onOpenCrewOverlay={(jid) => setCrewJobId(jid)}
									onOpenFile={openFile}
								/>
							) : (
								<MapTabPendingState error={changesQuery.error} />
							)
						) : tab === "trace" ? (
							traceQuery.data ? (
								<MapTrace
									overview={overview.data}
									trace={traceQuery.data}
									onOpenSearch={() => setSearchOpen(true)}
									onOpenFile={openFile}
								/>
							) : (
								<MapTabPendingState error={traceQuery.error} />
							)
						) : tab === "data" ? (
							dataQuery.data ? (
								<MapData
									overview={overview.data}
									dataView={dataQuery.data}
									initialTable={selectedTable}
									onTraceFrom={(id) => {
										setTraceFrom(id);
										setTab("trace");
									}}
									onOpenFile={openFile}
								/>
							) : (
								<MapTabPendingState error={dataQuery.error} />
							)
						) : tab === "overview" && focusedNode ? (
							nodeQuery.data ? (
								<MapFocus
									overview={overview.data}
									focus={nodeQuery.data}
									onBackToOverview={() => {
										setFocusedNode(null);
										setDrilledGroup(null);
									}}
									onBackToGroup={(g) => {
										setFocusedNode(null);
										setDrilledGroup(g);
									}}
									onFocusNode={setFocusedNode}
									onTraceFrom={(id) => {
										setTraceFrom(id);
										setFocusedNode(null);
										setTab("trace");
									}}
									onOpenFile={openFile}
								/>
							) : (
								<MapTabPendingState error={nodeQuery.error} />
							)
						) : tab === "overview" && drilledGroup ? (
							groupQuery.data ? (
								<MapPackages
									overview={overview.data}
									groupData={groupQuery.data}
									onBackToOverview={() => setDrilledGroup(null)}
									onFocusNode={setFocusedNode}
									onOpenFile={openFile}
								/>
							) : (
								<MapTabPendingState error={groupQuery.error} />
							)
						) : tab === "overview" && holo ? (
						<>
							<MapHolo
								overview={overview.data}
								selectedGroupId={selectedGroup}
								onSelectGroup={setSelectedGroup}
								onFlatten={() => setHolo(false)}
							/>
							<MapInspector
								overview={overview.data}
								selectedGroupId={selectedGroup}
								onChangeLayer={(_groupId, glob, nextLayer) => {
									updateRules.mutate(mergeUserLayerRule(overview.data?.rules, glob, nextLayer));
								}}
								onOpenPackages={(g) => setDrilledGroup(g)}
								onOpenFile={openFile}
							/>
						</>
					) : (
						<>
							<MapOverview
								overview={overview.data}
								selectedGroupId={selectedGroup}
								onSelectGroup={setSelectedGroup}
								onOpenGroup={(g) => setDrilledGroup(g)}
							/>
							<MapInspector
								overview={overview.data}
								selectedGroupId={selectedGroup}
								onChangeLayer={(_groupId, glob, nextLayer) => {
									updateRules.mutate(mergeUserLayerRule(overview.data?.rules, glob, nextLayer));
								}}
								onOpenPackages={(g) => setDrilledGroup(g)}
								onOpenFile={openFile}
							/>
						</>
					)}
					<MapSearch
						projectId={projectId}
						open={searchOpen}
						onClose={() => setSearchOpen(false)}
						onShowHit={(hit) => {
							if (hit.kind === "table" || hit.kind === "query") {
								setSelectedTable(hit.kind === "table" ? hit.name : null);
								setTab("data");
							} else if (hit.kind === "route") {
								setTraceFrom(hit.nodeId);
								setTab("trace");
							} else if (hit.kind === "package") {
								setTab("overview");
								setFocusedNode(null);
								setDrilledGroup(hit.groupId || null);
							} else {
								setTab("overview");
								setFocusedNode(hit.nodeId);
							}
						}}
						onOpenHit={(hit) => openFile(hit.path, hit.lineStart || 1)}
						onTraceHit={(hit) => {
							setTraceFrom(hit.nodeId);
							setTab("trace");
						}}
					/>
				</>
			)}
			</MapErrorBoundary>
			{openError ? (
				<div
					role="alert"
					data-testid="map-open-file-error"
					style={{
						position: "absolute",
						right: 16,
						bottom: 16,
						zIndex: 40,
						maxWidth: 380,
						padding: "10px 12px",
						borderRadius: 8,
						background: "var(--map-bg-card)",
						border: "1px solid var(--map-upward)",
						boxShadow: "var(--map-shadow-card)",
						display: "flex",
						alignItems: "center",
						gap: 10,
						fontSize: 12,
						color: "var(--map-text-canvas-primary)",
					}}
				>
					<span style={{ flex: 1, color: "var(--map-upward)" }}>{openError}</span>
					<button
						type="button"
						className="map-btn"
						style={{ height: 24, padding: "0 8px" }}
						onClick={() => setOpenError(null)}
					>
						{t("common.close", "Close")}
					</button>
				</div>
			) : null}
		</div>
	);

	return mode === "main" && !embeddedInShell && typeof document !== "undefined" ? createPortal(screen, document.body) : screen;
}
