// Fork addition (Shell). Header row above the sharp-list sidebar:
// - Sidebar open: logo first in the corner (after traffic lights on desktop
//   macOS; lined up with the menu icons in browser preview and on Linux), and
//   the sidebar toggle pinned 8px inside the sidebar's right edge.
// - Sidebar collapsed: unchanged toggle + history arrows cluster beside the
//   traffic lights (or top-left in browser preview / on Linux).
// Keeps [data-sidebar-brand], [data-brand-label], window drag regions,
// fullscreen/zoom behaviour, and logo-then-toggle keyboard order.

import { useCanGoBack, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, PanelLeft } from "@/components/app-icons";
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppShortcutId } from "../../../shared/shortcuts";
import { newDesktopUiEnabled } from "../../lib/new-desktop-ui";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { sidebarIsVisible, useUiStore } from "../../stores/ui-store";
import { BuildInfoTooltip } from "../BuildInfoTooltip";
import { useCanGoForward } from "../TitlebarNav";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { BrandWordmark } from "./BrandMark";

const SIDEBAR_TOGGLE_RIGHT_INSET = 8;
const TOGGLE_BUTTON_FALLBACK_WIDTH = 28;
const BRAND_TOGGLE_GAP = 6;

export interface ShellTitlebarProps {
	onBack?: () => void;
	historyLocked?: boolean;
	isFullScreen?: boolean;
	zoomFactor?: number;
}

/**
 * True only when native macOS traffic lights are present: Electron's preload
 * sets data-ao-platform="darwin" on real macOS desktop builds (and canvas-check
 * pages can mark the same attribute). Browser previews leave it unset.
 */
export function hasMacTrafficLights(): boolean {
	if (!isMacPlatform()) return false;
	return typeof document !== "undefined" && document.documentElement.dataset.aoPlatform === "darwin";
}

export function ShellTitlebar({
	onBack,
	historyLocked = false,
	isFullScreen = false,
	zoomFactor = 1,
}: ShellTitlebarProps) {
	const { t } = useTranslation();
	const toggleSidebar = useUiStore((state) => state.toggleSidebar);
	const isSidebarOpen = useUiStore(sidebarIsVisible);
	const router = useRouter();
	const canGoBack = useCanGoBack();
	const canGoForward = useCanGoForward();
	const showBrand = isSidebarOpen;
	const arrowsVisible = !showBrand;

	const newDesktopUi = useUiStore(newDesktopUiEnabled);
	useEffect(() => {
		if (newDesktopUi) return;
		if (showBrand) window.dispatchEvent(new Event("resize"));
	}, [newDesktopUi, showBrand, isFullScreen, zoomFactor]);

	const brandNudged = useRef(false);
	useEffect(() => {
		if (!newDesktopUi || !showBrand || brandNudged.current) return;
		brandNudged.current = true;
		window.dispatchEvent(new Event("resize"));
	}, [newDesktopUi, showBrand]);

	const chromeKey = `${isFullScreen}:${zoomFactor}`;
	const lastChromeKey = useRef(chromeKey);
	useEffect(() => {
		if (lastChromeKey.current === chromeKey) return;
		lastChromeKey.current = chromeKey;
		if (newDesktopUi && showBrand) window.dispatchEvent(new Event("resize"));
		// showBrand is read, not a trigger: a sidebar toggle must not nudge.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chromeKey]);

	const isMac = isMacPlatform();
	const isLinux = isLinuxPlatform();
	// Electron's preload sets data-ao-platform on DOMContentLoaded; re-read if it
	// lands right after initial mount.
	const [, setPlatformTick] = useState(0);
	useEffect(() => {
		if (!isMac || typeof document === "undefined" || document.readyState !== "loading") return;
		const onReady = () => setPlatformTick((n) => n + 1);
		document.addEventListener("DOMContentLoaded", onReady, { once: true });
		return () => document.removeEventListener("DOMContentLoaded", onReady);
	}, [isMac]);
	const hasTrafficLights = hasMacTrafficLights();
	// Desktop macOS windowed with sidebar open puts the logo + toggle row
	// directly below the traffic-light band so the logo aligns with the menu
	// icons in the left corner without colliding with native traffic lights.
	const belowTrafficLights = hasTrafficLights && !isFullScreen && isSidebarOpen;

	const navRef = useRef<HTMLElement>(null);
	const brandRef = useRef<HTMLSpanElement>(null);
	const toggleRef = useRef<HTMLDivElement>(null);
	const [navWidth, setNavWidth] = useState<number | undefined>(undefined);
	const [brandMaxWidth, setBrandMaxWidth] = useState<number | undefined>(undefined);

	useEffect(() => {
		if (!showBrand || (!isMac && !isLinux)) return;
		const sidebar = document.querySelector<HTMLElement>('[data-slot="sidebar-container"]');
		if (!sidebar) return;

		let lastWidth = -1;
		let lastNavLeft = -1;
		const fit = (sidebarWidth: number) => {
			if (sidebarWidth <= 0) return;
			const nav = navRef.current;
			const navLeft = nav ? nav.getBoundingClientRect().left : 0;
			if (sidebarWidth === lastWidth && navLeft === lastNavLeft) return;
			lastWidth = sidebarWidth;
			lastNavLeft = navLeft;

			setNavWidth(Math.max(0, Math.round(sidebarWidth - navLeft - SIDEBAR_TOGGLE_RIGHT_INSET)));

			const brand = brandRef.current;
			if (!brand) return;
			const brandLeft = brand.getBoundingClientRect().left;
			const toggleWidth = toggleRef.current?.offsetWidth || TOGGLE_BUTTON_FALLBACK_WIDTH;
			const available = sidebarWidth - brandLeft - SIDEBAR_TOGGLE_RIGHT_INSET - toggleWidth - BRAND_TOGGLE_GAP;
			setBrandMaxWidth(Math.max(24, Math.floor(available)));
		};

		const measure = () => fit(sidebar.getBoundingClientRect().width || sidebar.offsetWidth);
		measure();

		const observer = new ResizeObserver((entries) => {
			const width = entries[0]?.borderBoxSize?.[0]?.inlineSize ?? sidebar.getBoundingClientRect().width;
			fit(width);
		});
		observer.observe(sidebar);
		window.addEventListener("resize", measure);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
		};
	}, [hasTrafficLights, isFullScreen, isLinux, isMac, showBrand, zoomFactor]);

	if (!isMac && !isLinux) return null;

	const noDragStyle = isMac ? ({ WebkitAppRegion: "no-drag" } as CSSProperties) : undefined;
	const topClass = belowTrafficLights
		? "top-traffic-light-clearance"
		: isMac
			? "top-0"
			: "top-0.75";
	const heightClass =
		isMac && !isFullScreen && !belowTrafficLights ? "h-traffic-light-clearance" : "h-toolbar";

	const leftClass = isSidebarOpen
		? hasTrafficLights
			? "left-[21px]"
			: "left-[19px]"
		: hasTrafficLights
			? isFullScreen
				? "left-titlebar-cluster-left-fullscreen"
				: "left-titlebar-cluster-left"
			: isLinux
				? "left-titlebar-cluster-left-linux-panel"
				: "left-[10px]";

	const brandSlot = (
		<div
			aria-hidden={showBrand ? undefined : true}
			className={showBrand ? "pointer-events-auto min-w-0 overflow-hidden" : "pointer-events-none overflow-hidden"}
			data-slot="titlebar-brand"
			inert={!showBrand}
			style={{ width: showBrand ? "auto" : "0px", opacity: showBrand ? 1 : 0 }}
		>
			<span
				className="flex w-max select-none items-center gap-1.5 whitespace-nowrap text-base font-semibold leading-tight tracking-tight-lg text-foreground"
				data-sidebar-brand=""
				ref={brandRef}
				style={{ maxWidth: brandMaxWidth }}
			>
				<BuildInfoTooltip>
					<BrandWordmark onClick={() => void router.navigate({ to: "/" })} />
				</BuildInfoTooltip>
			</span>
		</div>
	);

	const toggleSlot = (
		<div
			className={isSidebarOpen ? "pointer-events-auto ml-auto shrink-0" : "pointer-events-auto shrink-0"}
			data-slot="titlebar-toggle"
			ref={toggleRef}
		>
			<ShellTitlebarButton
				label={isSidebarOpen ? t("shell.collapseSidebar") : t("shell.expandSidebar")}
				noDragStyle={noDragStyle}
				onClick={toggleSidebar}
				shortcut="toggle-sidebar"
			>
				<PanelLeft className="size-icon-lg" aria-hidden="true" />
			</ShellTitlebarButton>
		</div>
	);

	const historySlot = (
		<div
			aria-hidden={arrowsVisible ? undefined : true}
			className={arrowsVisible ? "pointer-events-auto overflow-hidden" : "pointer-events-none overflow-hidden"}
			data-slot="titlebar-history"
			inert={!arrowsVisible}
			style={{ width: arrowsVisible ? "auto" : "0px", opacity: arrowsVisible ? 1 : 0 }}
		>
			<div className={isMac && !hasTrafficLights ? "flex items-center gap-1 pl-[20px]" : "flex items-center gap-1"}>
				<ShellTitlebarButton
					disabled={!onBack && (historyLocked || !canGoBack)}
					label={t("titlebar.goBack")}
					noDragStyle={noDragStyle}
					onClick={onBack ?? (() => router.history.back())}
					shortcut="history-back"
				>
					<ArrowLeft className="size-icon-lg" aria-hidden="true" />
				</ShellTitlebarButton>
				<ShellTitlebarButton
					disabled={historyLocked || !canGoForward}
					label={t("titlebar.goForward")}
					noDragStyle={noDragStyle}
					onClick={() => router.history.forward()}
					shortcut="history-forward"
				>
					<ArrowRight className="size-icon-lg" aria-hidden="true" />
				</ShellTitlebarButton>
			</div>
		</div>
	);

	return (
		<nav
			aria-label={t("shell.titlebarNavLabel")}
			className={`fixed ${topClass} ${leftClass} z-titlebar flex ${heightClass} items-center ${isSidebarOpen ? "pointer-events-none" : "gap-1"}`}
			data-shell-titlebar={isSidebarOpen ? "open" : "collapsed"}
			data-slot="titlebar-nav"
			ref={navRef}
			style={isSidebarOpen && navWidth !== undefined ? { width: navWidth } : undefined}
		>
			{isSidebarOpen ? (
				<>
					{brandSlot}
					{toggleSlot}
					{historySlot}
				</>
			) : (
				<>
					{toggleSlot}
					<div className="flex items-center">
						{brandSlot}
						{historySlot}
					</div>
				</>
			)}
		</nav>
	);
}

function ShellTitlebarButton({
	label,
	shortcut,
	disabled,
	noDragStyle,
	onClick,
	children,
}: {
	label: string;
	shortcut: AppShortcutId;
	disabled?: boolean;
	noDragStyle?: CSSProperties;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className="inline-flex">
					<Button
						aria-label={label}
						aria-disabled={disabled || undefined}
						className="disabled:opacity-55"
						disabled={disabled}
						onClick={onClick}
						size="icon-sm"
						style={noDragStyle}
						type="button"
						variant="quiet"
					>
						{children}
					</Button>
				</span>
			</TooltipTrigger>
			<TooltipContent shortcut={shortcut} side="bottom">
				{label}
			</TooltipContent>
		</Tooltip>
	);
}
