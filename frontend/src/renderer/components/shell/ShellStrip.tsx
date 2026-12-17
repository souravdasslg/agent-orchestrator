// Fork addition (Shell). Persistent top strip of the work area: live background
// service indicator, running session count, Needs you count, command bar trigger,
// and NotificationCenter bell.

import { useRouter } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { effectiveShortcutBindings, shortcutBindingKeys, type AppShortcutId } from "../../../shared/shortcuts";
import { useSessionShortcut } from "../../hooks/useAppShortcut";
import type { DaemonStatus } from "../../lib/daemon-status";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { isMacPlatform } from "../../lib/platform";
import { usesPreviewWorkspaceData } from "../../lib/preview-mode";
import { useShellMaybe } from "../../lib/shell-context";
import { registerShellArchiveNavigator } from "../../lib/shell/archive-navigation";
import { registerProjectSettingsNavigator } from "../../lib/shell/project-settings-nav";
import { buildRunningList } from "../../lib/shell/rollups";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import { useKeybindingsStore } from "../../stores/keybindings-store";
import { sidebarOccupiesLayout, useUiStore } from "../../stores/ui-store";
import type { WorkspaceSummary } from "../../types/workspace";
import { NotificationCenter } from "../NotificationCenter";
import { dragStyle, noDragStyle } from "../PageTopbar";
import { ShellIcons } from "./shell-icons";
import "./shell-strip.css";

const EMPTY_WORKSPACES: WorkspaceSummary[] = [];

export function useShortcutLabel(id: AppShortcutId, fallbackMac: string, fallbackOther: string): string {
	const userOverrides = useKeybindingsStore((s) => s.overrides);
	return useMemo(() => {
		const isMac = isMacPlatform();
		const binding = effectiveShortcutBindings(id, isMac, userOverrides)[0];
		return binding ? shortcutBindingKeys(binding, isMac).join(isMac ? "" : "+") : isMac ? fallbackMac : fallbackOther;
	}, [fallbackMac, fallbackOther, id, userOverrides]);
}

export function useCommandPaletteShortcutLabel(): string {
	return useShortcutLabel("command-palette", "⌘K", "Ctrl+K");
}

export interface ShellStripProps {
	daemonState?: DaemonStatus["state"];
}

function stripDaemonStatus(state: DaemonStatus["state"] | undefined): "ready" | "starting" | "offline" {
	if (state === "ready") return "ready";
	if (state === "starting") return "starting";
	return "offline";
}

export function ShellStrip({ daemonState }: ShellStripProps = {}) {
	const { t } = useTranslation();
	const router = useRouter({ warn: false });
	const shell = useShellMaybe();
	const workspaces = useWorkspaceQuery().data ?? EMPTY_WORKSPACES;
	const { count: needsYouCount, crewJobsByProject } = useNeedsYouForWorkspaces(workspaces);
	const runningCount = useMemo(
		() => buildRunningList(workspaces, crewJobsByProject).length,
		[workspaces, crewJobsByProject],
	);
	const settingsOpen = useUiStore((s) => s.settingsModal?.scope === "global");
	const isSidebarOpen = useUiStore(sidebarOccupiesLayout);
	const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
	const shortcutLabel = useCommandPaletteShortcutLabel();

	const openNeedsYou = () => {
		if (router?.state?.location?.pathname === "/needs-you") return;
		void router?.navigate({ to: "/needs-you" });
	};

	useEffect(() => {
		if (!router) return;
		const unregisterArchive = registerShellArchiveNavigator((projectId) => {
			void router.navigate({ to: "/archive", search: projectId ? { project: projectId } : {} });
		});
		const unregisterProjectSettings = registerProjectSettingsNavigator((target) => {
			if (useUiStore.getState().settingsModal !== null) {
				useUiStore.getState().closeSettings();
			}
			void router.navigate(target);
		});
		return () => {
			unregisterArchive();
			unregisterProjectSettings();
		};
	}, [router]);

	useSessionShortcut("go-needs-you", () => {
		if (useUiStore.getState().isCommandPaletteOpen) return;
		openNeedsYou();
	});

	const effectiveDaemonState = daemonState ?? shell?.daemonStatus.state ?? (usesPreviewWorkspaceData ? "ready" : "stopped");
	const daemonKind = stripDaemonStatus(effectiveDaemonState);
	const daemonLabel =
		daemonKind === "ready"
			? t("shell.strip.live", "live")
			: daemonKind === "starting"
				? t("shell.strip.starting", "starting")
				: t("shell.strip.offline", "offline");

	const searchPlaceholder = settingsOpen
		? t("shell.strip.searchSettingsPlaceholder", "Find a setting")
		: t("shell.strip.searchPlaceholder", "Search or run a command");

	return (
		<div
			role="region"
			aria-label={t("shell.strip.aria", "Workspace status and commands")}
			className="shell-strip"
			data-shell-strip="true"
			data-sidebar-open={isSidebarOpen ? "true" : "false"}
			data-testid="shell-strip"
			style={dragStyle}
		>
			<span className="shell-strip__live" data-strip-daemon={daemonKind} data-testid="shell-strip-live">
				<span aria-hidden="true" className="shell-strip__lamp" />
				<span>{daemonLabel}</span>
			</span>

			<span className="shell-strip__metric" data-count={runningCount} data-testid="shell-strip-running">
				<span>{t("shell.strip.sessionsLabel", "sessions")}</span>{" "}
				<strong>{t("shell.strip.runningCount", { count: runningCount, defaultValue: "{{count}} running" })}</strong>
			</span>

			{needsYouCount > 0 ? (
				<button
					type="button"
					className="shell-strip__needs"
					data-count={needsYouCount}
					data-testid="shell-strip-needs-you"
					style={noDragStyle}
					onClick={openNeedsYou}
				>
					<span>{t("shell.strip.needsYou", "needs you")}</span>{" "}
					<strong>{needsYouCount}</strong>
				</button>
			) : null}

			<button
				type="button"
				className="shell-strip__search text-control"
				data-testid="shell-strip-search"
				aria-label={t("shell.strip.searchAria", { shortcut: shortcutLabel, defaultValue: "Search or run a command ({{shortcut}})" })}
				style={noDragStyle}
				onClick={() => queueMicrotask(() => setCommandPaletteOpen(true))}
			>
				<ShellIcons.Search size={13} className="shrink-0" />
				<span className="shell-strip__search-label">{searchPlaceholder}</span>
				<kbd className="shell-strip__kbd">{shortcutLabel}</kbd>
			</button>

			<div className="shell-strip__bell" data-testid="shell-strip-bell" style={noDragStyle}>
				<NotificationCenter style={noDragStyle} />
			</div>
		</div>
	);
}
