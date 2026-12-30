import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { AoBridge } from "../../../../preload";
import { APP_SHORTCUTS, isSplitPaneShortcut } from "../../../../shared/shortcuts";
import { type AgentReadinessSnapshot, useAgentReadinessQuery } from "../../../hooks/useAgentReadinessQuery";
import { useSettings } from "../../../hooks/useSettings";
import { useStayAwake } from "../../../hooks/useStayAwake";
import { useUpdateStatus } from "../../../hooks/useUpdateStatus";
import { aoBridge } from "../../../lib/bridge";
import { isMacPlatform } from "../../../lib/platform";
import { useSplitPanesEnabled } from "../../../lib/split-panes";
import { useTeamLink } from "../../../lib/team/team-link";
import { useUiStore } from "../../../stores/ui-store";
import type { ForkSettingsSectionId } from "./settings-model";

export function countAgentReadiness(agents: readonly AgentReadinessSnapshot[] | undefined): {
	ready: number;
	attention: number;
	available: number;
	total: number;
} {
	const list = agents ?? [];
	let ready = 0;
	let attention = 0;
	let available = 0;
	for (const agent of list) {
		if (agent.installation.state !== "installed") available += 1;
		else if (agent.authentication.state === "authorized") ready += 1;
		else attention += 1;
	}
	return { ready, attention, available, total: list.length };
}

export function useBrowserProfilesCount(): number | null {
	const profilesBridge = (aoBridge as Partial<AoBridge>).browserProfiles;
	const query = useQuery({
		queryKey: ["fork-settings-browser-profiles-count"],
		enabled: Boolean(profilesBridge?.list),
		staleTime: 60_000,
		retry: false,
		queryFn: async () => {
			if (!profilesBridge?.list) return null;
			const result = await profilesBridge.list();
			return result.profiles.length;
		},
	});
	return typeof query.data === "number" ? query.data : null;
}

export function useAppVersion(): string | undefined {
	const query = useQuery({
		queryKey: ["app-version"],
		queryFn: () => aoBridge.app.getVersion(),
		staleTime: Number.POSITIVE_INFINITY,
	});
	return query.data;
}

export function useForkSettingsSummaries(): {
	summaries: Record<ForkSettingsSectionId, string>;
	searchValues: Record<string, string>;
	agentCounts: { ready: number; attention: number; available: number };
	profileCount: number | null;
} {
	const { t } = useTranslation();
	const themePreference = useUiStore((s) => s.themePreference);
	const windowMaterial = useUiStore((s) => s.windowMaterial);
	const chatSendKeyMode = useUiStore((s) => s.chatSendKeyMode);
	const chatFollowUpMode = useUiStore((s) => s.chatFollowUpMode);
	const terminalCopyOnSelect = useUiStore((s) => s.terminalCopyOnSelect);
	const terminalClickMode = useUiStore((s) => s.terminalClickMode);
	const developerMode = useUiStore((s) => s.developerMode);
	const diagnostics = useUiStore((s) => s.diagnostics);
	const prView = useUiStore((s) => s.prView);
	const modularSidebar = useUiStore((s) => s.modularSidebar);
	const projectInstructions = useUiStore((s) => s.projectInstructions);
	const splitPanes = useSplitPanesEnabled();
	const { settings } = useSettings();
	const stayAwake = useStayAwake(true);
	const updateStatus = useUpdateStatus();
	const readinessQuery = useAgentReadinessQuery(true);
	const profileCount = useBrowserProfilesCount();
	const teamName = useTeamLink((state) => state.link?.name);

	const agentCounts = useMemo(
		() => countAgentReadiness(readinessQuery.data?.agents),
		[readinessQuery.data],
	);

	const visibleShortcutsCount = useMemo(
		() => APP_SHORTCUTS.filter((s) => splitPanes || !isSplitPaneShortcut(s.id)).length,
		[splitPanes],
	);

	const activeLabsCount = useMemo(() => {
		if (!developerMode) return 0;
		let count = 0;
		if (diagnostics) count += 1;
		if (settings?.canvas) count += 1;
		if (prView) count += 1;
		if (modularSidebar) count += 1;
		if (projectInstructions) count += 1;
		if (settings?.commitAttribution) count += 1;
		return count;
	}, [developerMode, diagnostics, settings?.canvas, settings?.commitAttribution, prView, modularSidebar, projectInstructions]);

	const modeLabel = t(`settings.theme.${themePreference}` as "settings.theme.dark");
	const defaultViewLabel =
		settings?.defaultSessionMode === "chat"
			? t("settings.sessionInterface.chat")
			: t("settings.sessionInterface.terminal");
	const sendKeyGlyph = chatSendKeyMode === "enter" ? "↵" : isMacPlatform() ? "⌘↵" : "Ctrl+↵";
	const offLabel = t("settings.bhq.summary.off");

	const updateSummary = useMemo(() => {
		switch (updateStatus.state) {
			case "checking":
				return t("settings.bhq.summary.checking");
			case "downloading":
			case "preparing":
				return t("settings.bhq.summary.downloading");
			case "available":
			case "downloaded":
				return t("settings.bhq.summary.updateReady");
			default:
				return t("settings.bhq.summary.upToDate");
		}
	}, [t, updateStatus.state]);

	const summaries: Record<ForkSettingsSectionId, string> = {
		appearance: modeLabel,
		agents: agentCounts.ready > 0 ? t("settings.bhq.summary.ready", { count: agentCounts.ready }) : "",
		sessions: t("settings.bhq.summary.sessions", { view: defaultViewLabel, key: sendKeyGlyph }),
		browser: profileCount !== null ? t("settings.bhq.summary.profiles", { count: profileCount }) : "",
		shortcuts: String(visibleShortcutsCount),
		thisMac: stayAwake.on || stayAwake.lidOn ? t("settings.bhq.summary.staysAwake") : offLabel,
		team: teamName ?? offLabel,
		labs: developerMode ? t("settings.bhq.summary.onCount", { count: activeLabsCount }) : offLabel,
		about: updateSummary,
	};

	const searchValues: Record<string, string> = {
		mode: modeLabel,
		"window-material": t(`settings.windowMaterial.${windowMaterial}` as "settings.windowMaterial.solid"),
		"default-view": defaultViewLabel,
		"send-key": sendKeyGlyph,
		"typing-while-works": chatFollowUpMode === "queue" ? t("settings.bhq.sessions.queue") : t("settings.bhq.sessions.steer"),
		"copy-on-select": terminalCopyOnSelect ? t("settings.bhq.summary.onCount", { count: 1 }) : offLabel,
		"terminal-clicks":
			terminalClickMode === "app" ? t("settings.terminalClicks.app") : t("settings.terminalClicks.select"),
		"stay-awake": stayAwake.on || stayAwake.lidOn ? t("settings.bhq.summary.staysAwake") : offLabel,
		"show-experiments": developerMode ? t("settings.bhq.summary.onCount", { count: activeLabsCount }) : offLabel,
	};

	return { summaries, searchValues, agentCounts, profileCount };
}
