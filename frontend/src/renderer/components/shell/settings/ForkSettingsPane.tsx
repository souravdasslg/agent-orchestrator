import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAppShortcut } from "../../../hooks/useAppShortcut";
import { useEdgeFade } from "../../../hooks/useEdgeFade";
import { aoBridge } from "../../../lib/bridge";
import { findSettingsTarget, highlightSettingsTarget, SETTINGS_FOCUS_HIGHLIGHT_MS } from "../../../lib/settings-focus";
import { useTelemetrySurface } from "../../../lib/ui-usage-telemetry";
import { useUiStore } from "../../../stores/ui-store";
import { BridgeHorizon } from "../../fork/BridgeHorizon";
import { useSettingsPage } from "../../SettingsDialog";
import { SettingsBrowserLinkContext, SettingsBrowserOverlay } from "../../settings/SettingsBrowserOverlay";
import { useForkSettingsStore, type ForkSettingsFocusRequest } from "./fork-settings-store";
import { FORK_SETTINGS_SECTIONS, forkSettingsSectionDef } from "./settings-model";
import { AgentsSection } from "./sections/AgentsSection";
import { AppearanceSection } from "./sections/AppearanceSection";
import { BrowserAndComputerUseSection } from "./sections/BrowserAndComputerUseSection";
import { LabsSection } from "./sections/LabsSection";
import { SessionsAndChatSection } from "./sections/SessionsAndChatSection";
import { ShortcutsSection } from "./sections/ShortcutsSection";
import { TeamSection } from "./sections/TeamSection";
import { ThisMacSection } from "./sections/ThisMacSection";
import { UpdatesAndAboutSection } from "./sections/UpdatesAndAboutSection";
import "./fork-settings.css";

const FOCUS_RETRY_MS = 100;
const FOCUS_ATTEMPTS = 40;
const POPUP_SELECTOR = '[role="menu"], [role="listbox"], [role="dialog"], [data-radix-popper-content-wrapper]';

let nextForkBrowserRequestId = 0;

function useForkSettingsRowFocus(
	scrollerRef: RefObject<HTMLDivElement | null>,
	request: ForkSettingsFocusRequest | null,
	activeSection: string,
) {
	useEffect(() => {
		if (!request || request.section !== activeSection) return;
		let attempts = 0;
		let timer: number | undefined;
		let clearHighlight: (() => void) | undefined;
		const tryFocus = () => {
			const root = scrollerRef.current;
			const target = root ? findSettingsTarget(root, request.label) : null;
			if (target) {
				clearHighlight = highlightSettingsTarget(target);
				timer = window.setTimeout(() => clearHighlight?.(), SETTINGS_FOCUS_HIGHLIGHT_MS);
				return;
			}
			if (++attempts < FOCUS_ATTEMPTS) {
				timer = window.setTimeout(tryFocus, FOCUS_RETRY_MS);
			}
		};
		timer = window.setTimeout(tryFocus, 0);
		return () => {
			window.clearTimeout(timer);
			clearHighlight?.();
		};
	}, [activeSection, request, scrollerRef]);
}

export function ForkSettingsPane() {
	const page = useSettingsPage();
	const settingsModal = useUiStore((s) => s.settingsModal);
	const activeSection = useForkSettingsStore((s) => s.activeSection);
	const labsSubview = useForkSettingsStore((s) => s.labsSubview);
	const focusRequest = useForkSettingsStore((s) => s.focusRequest);
	const syncFromModal = useForkSettingsStore((s) => s.syncFromModal);
	const selectSection = useForkSettingsStore((s) => s.selectSection);
	const stepSection = useForkSettingsStore((s) => s.stepSection);
	const openLabsSubview = useForkSettingsStore((s) => s.openLabsSubview);

	const scrollerRef = useRef<HTMLDivElement>(null);
	const [browserRequest, setBrowserRequest] = useState<{ id: number; url: string } | null>(null);
	const openSettingsBrowser = useCallback((url: string) => {
		setBrowserRequest({ id: ++nextForkBrowserRequestId, url });
	}, []);

	useLayoutEffect(() => {
		syncFromModal(settingsModal);
	}, [settingsModal, syncFromModal]);

	useEffect(() => {
		if (!page) setBrowserRequest(null);
	}, [page]);

	const isOpen = page !== null;

	useEffect(() => {
		if (!isOpen) return;
		const step = (direction: -1 | 1) => {
			page.setSearchQuery("");
			stepSection(direction);
		};
		const disposers = [
			aoBridge.app.onPreviousSessionShortcut(() => step(-1)),
			aoBridge.app.onNextSessionShortcut(() => step(1)),
			aoBridge.app.onPreviousTabShortcut(() => step(-1)),
			aoBridge.app.onNextTabShortcut(() => step(1)),
		];
		return () => disposers.forEach((dispose) => dispose());
	}, [isOpen, page, stepSection]);

	useAppShortcut(
		"jump-to-session",
		({ index }) => {
			if (index === undefined) return;
			const target = FORK_SETTINGS_SECTIONS[index];
			if (target) {
				page?.setSearchQuery("");
				selectSection(target.id, { labsSubview: null });
			}
		},
		isOpen,
	);

	// Intercept Esc before ActiveSettingsBridge when returning from an inline Labs subview.
	useEffect(() => {
		if (!isOpen || !labsSubview) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing) return;
			if (page.searchQuery) return;
			const target = event.target instanceof Element ? event.target : null;
			const focused = document.activeElement instanceof Element ? document.activeElement : null;
			if (target?.closest("[data-settings-inline-edit]")) return;
			if ([target, focused].some((el) => el?.closest(POPUP_SELECTOR))) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			openLabsSubview(null);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [isOpen, labsSubview, openLabsSubview, page]);

	const sectionDef = forkSettingsSectionDef(activeSection);
	useForkSettingsRowFocus(scrollerRef, focusRequest, activeSection);
	useEdgeFade(scrollerRef, "y", [activeSection, labsSubview]);
	useTelemetrySurface(sectionDef.telemetrySurface, isOpen);

	if (!page) return null;

	const globalModal = settingsModal?.scope === "global" ? settingsModal : null;
	const widthAttr = sectionDef.wide ? "wide" : sectionDef.agentsWidth ? "agents" : undefined;

	return (
		<SettingsBrowserLinkContext.Provider value={openSettingsBrowser}>
			<div
				className="bhq-settings-pane"
				data-fork-settings="true"
				data-settings-section={activeSection}
				data-testid="settings-page"
			>
				<BridgeHorizon />
				<div
					className="bhq-settings-viewport settings-thin-scrollbar edge-fade [--edge-fade-end-size:0px]"
					data-telemetry-surface={sectionDef.telemetrySurface}
					data-testid="fork-settings-scroller"
					ref={scrollerRef}
				>
					<div className="bhq-settings-scroll" data-width={widthAttr}>
						{activeSection === "appearance" ? <AppearanceSection /> : null}
						{activeSection === "agents" ? (
							<AgentsSection
								focusAgentId={globalModal?.focusAgentId}
								hostId={globalModal?.hostId}
								showDiagnostics={globalModal?.showDiagnostics}
								startLogin={globalModal?.startLogin}
							/>
						) : null}
						{activeSection === "sessions" ? <SessionsAndChatSection /> : null}
						{activeSection === "browser" ? <BrowserAndComputerUseSection /> : null}
						{activeSection === "shortcuts" ? <ShortcutsSection /> : null}
						{activeSection === "thisMac" ? <ThisMacSection /> : null}
						{activeSection === "team" ? <TeamSection /> : null}
						{activeSection === "labs" ? <LabsSection /> : null}
						{activeSection === "about" ? <UpdatesAndAboutSection /> : null}
					</div>
				</div>
			</div>
			{browserRequest
				? createPortal(
						<SettingsBrowserOverlay
							key={browserRequest.id}
							onClose={() => setBrowserRequest(null)}
							request={browserRequest}
						/>,
						document.body,
					)
				: null}
		</SettingsBrowserLinkContext.Provider>
	);
}
