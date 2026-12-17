// Fork addition (Crew). The Studio selection panel's command card: renders ONLY
// actions valid for the selected member's current state, each with its hotkey.

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember, CrewSeat } from "../../types/crew";
import { ShellIcons } from "../shell/shell-icons";

export interface MemberCommandContext {
	member: CrewMember;
	job?: CrewJob;
	seat?: CrewSeat;
	nextWriter?: CrewMember;
}

export interface MemberCommandActions {
	onPassPen?: () => void;
	onStopTurn?: () => void;
	onMessage: () => void;
	onOpenInApp: () => void;
	onApprovePlan?: () => void;
	onChangePlan?: () => void;
	onCallMember?: () => void;
	approving?: boolean;
	busy?: boolean;
}

export interface CommandItem {
	id: string;
	label: string;
	hotkey?: string;
	icon: ReactNode;
	accent?: boolean;
	danger?: boolean;
	disabled?: boolean;
	onClick: () => void;
}

/** Pure selector returning the exact valid actions for a member right now. */
export function buildMemberCommands(
	ctx: MemberCommandContext,
	actions: MemberCommandActions,
	labels: {
		passPen: string;
		stopTurn: string;
		message: string;
		openInApp: string;
		approvePlan: string;
		changePlan: string;
		call: string;
	},
): CommandItem[] {
	const { member, job, seat, nextWriter } = ctx;
	const items: CommandItem[] = [];

	const holdsPen = Boolean(job && job.phase === "running" && job.pen === member.id);
	const isCaptainWaitingPlan = Boolean(
		member.role === "captain" && job && job.phase === "awaiting_approval",
	);
	const isWorking = seat?.state === "working";
	const isStandby = Boolean(seat?.standby);

	if (isCaptainWaitingPlan && actions.onApprovePlan) {
		items.push({
			id: "approve-plan",
			label: labels.approvePlan,
			hotkey: "A",
			icon: <ShellIcons.Check size={14} />,
			accent: true,
			disabled: actions.approving,
			onClick: actions.onApprovePlan,
		});
		if (actions.onChangePlan) {
			items.push({
				id: "change-plan",
				label: labels.changePlan,
				hotkey: "R",
				icon: <ShellIcons.MessagesSquare size={14} />,
				onClick: actions.onChangePlan,
			});
		}
	}

	if (holdsPen && nextWriter && actions.onPassPen) {
		items.push({
			id: "pass-pen",
			label: labels.passPen,
			hotkey: "P",
			icon: <ShellIcons.Pencil size={14} />,
			accent: true,
			disabled: actions.busy,
			onClick: actions.onPassPen,
		});
	}

	if (isStandby && actions.onCallMember) {
		items.push({
			id: "call-member",
			label: labels.call,
			hotkey: "C",
			icon: <ShellIcons.AtSign size={14} />,
			disabled: actions.busy,
			onClick: actions.onCallMember,
		});
	}

	if (isWorking && actions.onStopTurn) {
		items.push({
			id: "stop-turn",
			label: labels.stopTurn,
			hotkey: "S",
			icon: <ShellIcons.CircleStop size={14} />,
			disabled: actions.busy,
			onClick: actions.onStopTurn,
		});
	}

	items.push({
		id: "message",
		label: labels.message,
		hotkey: "M",
		icon: <ShellIcons.AtSign size={14} />,
		onClick: actions.onMessage,
	});

	items.push({
		id: "open-in-app",
		label: labels.openInApp,
		hotkey: "O",
		icon: <ShellIcons.SquareArrowOutUpRight size={14} />,
		onClick: actions.onOpenInApp,
	});

	return items;
}

export function StudioCommandCard({
	items,
	testId = "studio-command-card",
}: {
	items: readonly CommandItem[];
	testId?: string;
}) {
	return (
		<div className="studio-cmd-grid grid grid-cols-2 gap-1.5 border-b border-border px-4 py-3" data-testid={testId}>
			{items.map((item) => (
				<button
					key={item.id}
					type="button"
					disabled={item.disabled}
					data-studio-cmd={item.id}
					data-accent={item.accent ? "true" : undefined}
					data-danger={item.danger ? "true" : undefined}
					onClick={item.onClick}
					className={cn(
						"studio-cmd-btn flex h-8 items-center gap-2 rounded-md px-2.5 text-control font-medium transition-none disabled:opacity-50",
						item.accent
							? "shell-btn-accent"
							: item.danger
								? "bg-[var(--shell-card)] text-destructive shadow-[inset_0_0_0_1px_var(--border)] hover:bg-destructive/15"
								: "bg-[var(--shell-card)] text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent hover:text-foreground",
					)}
				>
					<span aria-hidden="true" className={cn("studio-cmd-icon shrink-0", !item.accent && !item.danger && "text-muted-foreground")}>
						{item.icon}
					</span>
					<span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
					{item.hotkey ? (
						<kbd className={cn("studio-cmd-key text-caption", item.accent ? "text-foreground" : "text-[var(--shell-faint)]")}>
							{item.hotkey}
						</kbd>
					) : null}
				</button>
			))}
		</div>
	);
}

export function useMemberCommandLabels(shellOn: boolean = shellEnabled()) {
	const { t } = useTranslation();
	return {
		passPen: shellOn ? t("studio.cmd.handOver") : t("studio.cmd.passPen", "Pass the pen"),
		stopTurn: t("studio.cmd.stopTurn", "Stop turn"),
		message: t("studio.cmd.message", "Message"),
		openInApp: t("studio.cmd.openInApp", "Open in app"),
		approvePlan: t("studio.plan.approve", "Approve plan"),
		changePlan: t("studio.plan.change", "Change plan"),
		call: t("studio.cmd.call", "Call"),
	};
}
