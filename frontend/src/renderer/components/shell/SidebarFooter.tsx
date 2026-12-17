// Fork addition (Shell). Sharp-list sidebar footer: one row above a hairline
// holding Settings, the 60s subscription usage meter, and a ⋯ menu (Usage,
// Stay Awake on macOS; Sign in and Connect mobile stay behind SHELL_FLAGS).

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Gauge, TriangleAlert } from "@/components/app-icons";
import { type AgentAccount, type AgentAccountLimitWindow, useAgentAccounts } from "../../hooks/useAgentAccounts";
import { useUpdateStatus } from "../../hooks/useUpdateStatus";
import { aoBridge } from "../../lib/bridge";
import { SHELL_FLAGS } from "../../lib/shell/shell-flags";
import { formatResetTime, groupAccounts, usedPercent } from "../../lib/usage-limits";
import { cn } from "../../lib/utils";
import { AwakeMenuItem, awakeNeedsAttention, useFooterStayAwake } from "../AwakeControl";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import { SidebarUpdateRow } from "../SidebarUpdate";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { usedTone } from "../usage/UsageLimits";
import { ShellIcons } from "./shell-icons";
import "./shell.css";

export interface FooterUsageMeterData {
	providerLabel: string;
	percent: number;
	tone: string | null;
	resetsLabel: string | null;
}

const PROVIDER_SHORT_NAME: Record<AgentAccount["provider"], string> = {
	claude: "Claude",
	codex: "Codex",
	agy: "AGY",
};

/**
 * Picks the default subscription account's session limit window:
 * - Claude / AGY: `five_hour` window (falling back to shortest by durationMinutes)
 * - Codex: shortest window by durationMinutes
 * Returns null for API-key accounts or when no limit window is available.
 */
export function selectFooterUsageMeter(
	accounts: readonly AgentAccount[],
	now: Date,
	locale: string,
): FooterUsageMeterData | null {
	const groups = groupAccounts(accounts);
	// Prefer Claude if a default subscription exists, else first provider with a window.
	const orderedGroups = [...groups].sort((a, b) => Number(b.provider === "claude") - Number(a.provider === "claude"));
	for (const group of orderedGroups) {
		const primary = group.accounts.find((a) => a.default) ?? group.accounts[0];
		const windows = primary?.limits?.windows ?? [];
		if (windows.length === 0) continue;
		const win = pickSessionWindow(group.provider, windows);
		if (!win) continue;
		const pct = Math.round(usedPercent(win.usedPercent));
		return {
			providerLabel: PROVIDER_SHORT_NAME[group.provider],
			percent: pct,
			tone: usedTone(pct),
			resetsLabel: formatResetTime(win.resetsAt, now, locale),
		};
	}
	return null;
}

function pickSessionWindow(
	provider: AgentAccount["provider"],
	windows: readonly AgentAccountLimitWindow[],
): AgentAccountLimitWindow | undefined {
	if (provider !== "codex") {
		const fiveHour = windows.find((w) => w.id === "five_hour");
		if (fiveHour) return fiveHour;
	}
	return [...windows].sort((a, b) => (a.durationMinutes ?? Number.MAX_SAFE_INTEGER) - (b.durationMinutes ?? Number.MAX_SAFE_INTEGER))[0];
}

export interface SidebarFooterProps {
	onOpenSettings: () => void;
	onOpenUsage: () => void;
	onOpenConnectMobile?: () => void;
	usageActive?: boolean;
	daemonState?: string;
}

export function SidebarFooter({ onOpenSettings, onOpenUsage, onOpenConnectMobile, usageActive = false, daemonState }: SidebarFooterProps) {
	const { t, i18n } = useTranslation();
	const accountsQuery = useAgentAccounts(true);
	const updateStatus = useUpdateStatus();
	const stayAwake = useFooterStayAwake();
	const awakeAlert = awakeNeedsAttention(stayAwake);

	const meter = useMemo(
		() => selectFooterUsageMeter(accountsQuery.data ?? [], new Date(), i18n.language),
		[accountsQuery.data, i18n.language],
	);

	const meterTooltip = meter
		? meter.resetsLabel
			? t("shell.footer.usageTooltipWithReset", {
					provider: meter.providerLabel,
					percent: meter.percent,
					reset: meter.resetsLabel,
					defaultValue: "{{provider}} · session {{percent}}% · resets {{reset}}",
				})
			: t("shell.footer.usageTooltip", {
					provider: meter.providerLabel,
					percent: meter.percent,
					defaultValue: "{{provider}} · session {{percent}}%",
				})
		: "";

	return (
		<div className="flex flex-col" data-testid="shell-sidebar-footer">
			{/* Always-present daemon status mirror for smoke checks. */}
			{daemonState ? (
				<span aria-hidden="true" className="sr-only" data-testid="daemon-status" data-state={daemonState}>
					{`daemon ${daemonState}`}
				</span>
			) : null}

			<div className="px-2">
				<SidebarUpdateRow
					status={updateStatus}
					onRequestInstall={() => void aoBridge.updates.install()}
					tabIndex={0}
				/>
			</div>

			<div className="mx-2 flex h-[30px] items-center gap-[6px] pl-0 pr-[4px]">
				<button
					type="button"
					data-telemetry-id="sidebar.settings"
					data-ao-target="settings-agents"
					onClick={onOpenSettings}
					className={cn(
						NAV_ROW_HIGHLIGHT_HOST_CLASS,
						"relative flex h-full min-w-0 flex-1 items-center gap-[10px] rounded-md pl-[10px] pr-2 text-left text-control font-medium text-[var(--shell-row-text)] transition-none select-none",
					)}
				>
					<NavRowHighlight />
					<ShellIcons.Settings size={16} className="relative z-[1] shrink-0 text-muted-foreground" />
					<span className="relative z-[1] truncate">{t("shell.settings", "Settings")}</span>
				</button>

				{meter ? (
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								data-testid="shell-usage-meter"
								data-active={usageActive ? "true" : undefined}
								aria-current={usageActive ? "page" : undefined}
								onClick={onOpenUsage}
								aria-label={meterTooltip}
								className={cn(
									"flex h-6 shrink-0 items-center gap-[6px] rounded-sm px-1.5 text-caption transition-none",
									usageActive
										? "bg-[var(--color-interactive-active)] text-foreground"
										: "text-[var(--shell-faint)] hover:bg-accent hover:text-foreground",
								)}
							>
								<span>{meter.providerLabel.toLowerCase()}</span>
								<span className="block h-[4px] w-[34px] overflow-hidden rounded-xs bg-[var(--shell-meter-track)]">
									<span
										className={cn("block h-full", meter.tone ?? "bg-muted-foreground")}
										style={{ width: `${meter.percent}%` }}
									/>
								</span>
								<span className="shell-tabular">{`${meter.percent}%`}</span>
							</button>
						</TooltipTrigger>
						<TooltipContent side="top">{meterTooltip}</TooltipContent>
					</Tooltip>
				) : null}

				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button
							type="button"
							data-testid="shell-footer-more"
							aria-label={t("shell.footer.more", "More options")}
							className="relative grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<ShellIcons.Ellipsis size={14} />
							{awakeAlert ? (
								<TriangleAlert
									className="absolute -right-0.5 -top-0.5 size-icon-glyph fill-background text-error"
									strokeWidth={2.5}
									aria-hidden="true"
								/>
							) : null}
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" side="top" className="w-48">
						<DropdownMenuItem onSelect={onOpenUsage} className="flex items-center gap-2">
							<Gauge className="size-icon-sm text-muted-foreground" aria-hidden="true" />
							<span>{t("shell.usage", "Usage")}</span>
						</DropdownMenuItem>
						<AwakeMenuItem stay={stayAwake} />
						{SHELL_FLAGS.showConnectMobile && onOpenConnectMobile ? (
							<DropdownMenuItem onSelect={onOpenConnectMobile}>
								<span>{t("settings.connectMobile", "Connect mobile")}</span>
							</DropdownMenuItem>
						) : null}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</div>
	);
}
