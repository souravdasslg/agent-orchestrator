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
import { Component, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { isDialogOrMenuOpen } from "../../lib/dom-selectors";
import { useCodemapChanges, useCodemapCrewOverlay, useCodemapData, useCodemapGroup, useCodemapLiveEvents, useCodemapNode, useCodemapOverview, useCodemapTrace, useCodemapUpdateRules } from "../../lib/map/map-hooks";
import { mapBridge, useMapWindow } from "../../lib/map/map-window";
import { isEditableElement, usePageEscape } from "../../lib/shell/page-escape";
import { useUiStore } from "../../stores/ui-store";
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

const KEY_HINT_SEARCH = "⌘K";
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
					<div
						style={{
							position: "absolute",
							left: "50%",
							top: "42%",
							transform: "translate(-50%, -50%)",
							width: 400,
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
						<b style={{ fontSize: 14, color: "var(--map-text-canvas-primary)" }}>
							{this.props.resetTitle ?? "The map hit an error"}
						</b>
						<small style={{ fontSize: 12, lineHeight: 1.45, color: "var(--map-text-canvas-secondary)" }}>
							{this.state.error.message}
						</small>
						<div>
							<button
								type="button"
								className="map-btn pri"
								data-testid="map-error-reset"
								onClick={this.handleReset}
							>
								{this.props.resetLabel ?? "Reset view"}
							</button>
						</div>
					</div>
				</div>
			);
		}
		return this.props.children;
	}
}

export function MapShell({
	projectId,
	mode,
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

	const overview = useCodemapOverview(projectId);
	const groupQuery = useCodemapGroup(projectId, tab === "overview" && !focusedNode ? drilledGroup : null);
	const nodeQuery = useCodemapNode(projectId, tab === "overview" ? focusedNode : null);
	const dataQuery = useCodemapData(projectId, tab === "data");
	const traceQuery = useCodemapTrace(projectId, traceFrom, "", tab === "trace");
	const changesQuery = useCodemapChanges(projectId, "", tab === "changes" && !crewJobId);
	const crewOverlayQuery = useCodemapCrewOverlay(projectId, crewJobId, tab === "changes" && Boolean(crewJobId));
	const updateRules = useCodemapUpdateRules(projectId);
	const liveEvent = useCodemapLiveEvents(projectId);
	const mapWin = useMapWindow();
	const bridge = mapBridge();

	const checkoutPath = overview.data?.checkout ?? "";

	const openFile = useCallback(
		(filePath: string, line?: number) => {
			if (!filePath || !bridge || !checkoutPath) return;
			void bridge.openFile({ checkoutPath, filePath, ...(line ? { line } : {}) }).catch(() => undefined);
		},
		[bridge, checkoutPath],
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

	// Keyboard shortcuts: Cmd/Ctrl+K search, 2 toggle 2.5D, Esc closes search.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				setSearchOpen((prev) => !prev);
				return;
			}
			if (e.key === "Escape") {
				const ui = useUiStore.getState();
				if (
					searchOpen &&
					!e.defaultPrevented &&
					!isDialogOrMenuOpen() &&
					!ui.isCommandPaletteOpen &&
					ui.settingsModal === null &&
					ui.archiveModal === null
				) {
					e.preventDefault();
					setSearchOpen(false);
				}
				return;
			}
			if (!isEditableElement(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === "2") {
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
		onNavigateBack: mode === "main" ? (router ? undefined : onExit) : () => undefined,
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
		<div className="map-root" data-testid="map-screen" data-map-mode={mode}>
			<header className="map-top" data-testid="map-topbar">
				<button type="button" className="map-pill" data-testid="map-project-pill">
					<GitBranch size={13} strokeWidth={2.4} aria-hidden="true" />
					<span>{projectName}</span>
					{subRef ? <span className="sub">{subRef}</span> : null}
					<ChevronDown size={13} strokeWidth={2.4} aria-hidden="true" />
				</button>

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

				<span className="map-sp" />

				<button
					type="button"
					className="map-search-trigger"
					data-testid="map-search-trigger"
					onClick={() => setSearchOpen(true)}
				>
					<Search size={13} strokeWidth={2.4} aria-hidden="true" />
					<span>{t("map.search.placeholder")}</span>
					<span className="kb">{KEY_HINT_SEARCH}</span>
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
									onExit?.();
								}}
							>
								<PictureInPicture2 size={14} strokeWidth={2.4} aria-hidden="true" />
								{t("map.actions.popOut")}
							</button>
						) : null}
						<button type="button" className="map-tbtn" data-testid="map-exit" onClick={onExit}>
							<LogOut size={14} strokeWidth={2.4} aria-hidden="true" />
							{t("map.actions.exit")}
							<span className="map-kbd">{KEY_HINT_ESC}</span>
						</button>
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
									availableCrewJobId={initialCrewJobId}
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
		</div>
	);

	return mode === "main" && typeof document !== "undefined" ? createPortal(screen, document.body) : screen;
}
