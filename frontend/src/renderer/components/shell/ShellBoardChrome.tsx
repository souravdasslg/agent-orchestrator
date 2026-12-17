// Fork addition (Shell). Board tab toolbar, empty project state, and footer bar.

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Archive, Plus, SquareKanban } from "@/components/app-icons";
import { getShellBoardColumns } from "../../lib/shell/board-lanes";
import type { KanbanColumn } from "../../types/workspace";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { ShortcutCaps } from "../ui/kbd";
import { useShortcutKeys } from "../ui/tooltip";
import "./board.css";

const EMPTY_LANE_LAMP: Readonly<Record<Exclude<KanbanColumn, "archive">, "ok" | "warn" | "off">> = {
	building: "ok",
	validating: "off",
	needs_review: "warn",
	ready: "off",
};

const EMPTY_SLOT_DEPTHS = [1, 2, 3] as const;

function formatShortcutInline(keys: readonly string[]): string {
	return keys.every((key) => key.length === 1) ? keys.join("") : keys.join("+");
}

export function ShellBoardToolbar({
	search,
	showLeadHint = true,
}: {
	search: ReactNode;
	showLeadHint?: boolean;
}) {
	const { t } = useTranslation();
	const newSessionKeys = useShortcutKeys("new-session");
	const leadKeys = useShortcutKeys("open-orchestrator");

	return (
		<div className="bhq-board-toolbar" data-testid="shell-board-toolbar">
			<div className="bhq-board-filter">{search}</div>
			<div className="bhq-board-hints" aria-hidden="true">
				{newSessionKeys ? (
					<span className="bhq-board-hint">
						<ShortcutCaps keys={newSessionKeys} />
						<span>{t("shell.project.newSession")}</span>
					</span>
				) : null}
				{showLeadHint && leadKeys ? (
					<span className="bhq-board-hint">
						<ShortcutCaps keys={leadKeys} />
						<span>{t("shell.project.openLeadChat")}</span>
					</span>
				) : null}
			</div>
		</div>
	);
}

export function ShellBoardEmpty({
	guest = false,
	onNewSession,
	offer,
}: {
	guest?: boolean;
	onNewSession: () => void;
	offer?: ReactNode;
}) {
	const { t } = useTranslation();
	const columns = getShellBoardColumns(t);
	const newSessionKeys = useShortcutKeys("new-session");

	return (
		<div className="bhq-board-empty" data-testid="shell-board-empty" data-telemetry-zone="board.empty">
			<div className="bhq-board-empty-lanes" aria-hidden="true" data-testid="shell-board-empty-lanes">
				{columns.map((column) => {
					const lamp = EMPTY_LANE_LAMP[column.column as Exclude<KanbanColumn, "archive">] ?? "off";
					return (
						<div key={column.column} className="bhq-board-empty-lane" data-empty-lane={column.column}>
							<div className="bhq-board-empty-lane-header">
								<span data-bhq-lamp={lamp} />
								<span>{column.label}</span>
								<span className="bhq-board-empty-lane-count">0</span>
							</div>
							{EMPTY_SLOT_DEPTHS.map((depth) => (
								<div key={depth} className="bhq-board-empty-slot" data-slot-depth={depth} />
							))}
						</div>
					);
				})}
			</div>

			<div className="bhq-board-empty-center">
				<BridgePanel className="bhq-board-empty-panel" faceClassName="bhq-board-empty-face">
					<span className="bhq-board-empty-emblem" aria-hidden="true">
						<SquareKanban className="size-icon-display" aria-hidden="true" />
					</span>
					<h2 className="bhq-board-empty-title">{t("shell.board.emptyTitle")}</h2>
					<p className="bhq-board-empty-body">{t("shell.board.emptyBody")}</p>
					{guest ? null : (
						<Button
							type="button"
							variant="primary"
							className="bhq-board-empty-cta"
							data-testid="board-empty-new-session"
							data-ao-target="new-chat"
							onClick={onNewSession}
						>
							<Plus className="size-icon-sm" aria-hidden="true" />
							<span>{t("shell.project.newSession")}</span>
							{newSessionKeys ? (
								<kbd className="bhq-board-empty-shortcut" aria-hidden="true">
									{formatShortcutInline(newSessionKeys)}
								</kbd>
							) : null}
						</Button>
					)}
				</BridgePanel>
				{offer ? <div className="bhq-board-empty-offer">{offer}</div> : null}
			</div>
		</div>
	);
}

export function ShellBoardFooter({
	archivedCount,
	onOpenArchive,
}: {
	archivedCount: number;
	onOpenArchive: () => void;
}) {
	const { t } = useTranslation();

	return (
		<div className="bhq-board-footer" data-testid="shell-board-footer" data-telemetry-zone="board.footer">
			<Button
				type="button"
				variant="quiet"
				size="sm"
				data-testid="board-archive-button"
				aria-label={t("shell.board.archiveCountAria", { count: archivedCount })}
				onClick={onOpenArchive}
			>
				<Archive className="size-icon-sm" aria-hidden="true" />
				<span>{t("shell.archive")}</span>
				<span className="bhq-board-footer-count" data-testid="board-archive-count">
					{archivedCount}
				</span>
			</Button>
		</div>
	);
}
