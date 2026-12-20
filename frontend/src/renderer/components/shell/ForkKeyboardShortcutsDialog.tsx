import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Search } from "@/components/app-icons";
import {
	effectiveShortcutBindings,
	shortcutBindingKeys,
	type AppShortcutId,
	type KeybindingOverrides,
} from "../../../shared/shortcuts";
import { useRestoreFocusOnClose } from "../../hooks/useRestoreFocusOnClose";
import { shortcutLabelKeys } from "../../i18n/key-maps";
import type { MessageKey } from "../../i18n/messages";
import { isDialogOrMenuOpen } from "../../lib/dom-selectors";
import { isMacPlatform } from "../../lib/platform";
import { useShortcutSheetBareKey } from "../../lib/shell/shortcut-sheet-key";
import { useKeybindingsStore } from "../../stores/keybindings-store";
import { useUiStore, type ChatFollowUpMode, type ChatSendKeyMode } from "../../stores/ui-store";
import { shortcutKeysDescription } from "../ShortcutKeys";
import { Button } from "../ui/button";
import { CloseButton } from "../ui/close-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import "./overlays.css";

interface ForkShortcutRow {
	id: string;
	label: string;
	bindings: readonly (readonly string[])[];
	haystack?: string;
}

interface ForkShortcutSection {
	id: string;
	title: string;
	rows: ForkShortcutRow[];
}

interface ForkShortcutSpec {
	id: AppShortcutId;
	labelKey?: MessageKey;
	includeBareQuestion?: boolean;
}

const GENERAL_SPECS: readonly ForkShortcutSpec[] = [
	{ id: "new-session" },
	{ id: "command-palette", labelKey: "shell.shortcuts.label.commandBar" },
	{ id: "quick-open-file", labelKey: "shell.shortcuts.label.findFile" },
	{ id: "open-settings", labelKey: "shell.shortcuts.label.settings" },
	{ id: "keyboard-shortcuts", labelKey: "shell.shortcuts.label.shortcuts", includeBareQuestion: true },
];

const PANELS_SPECS: readonly ForkShortcutSpec[] = [
	{ id: "toggle-sidebar" },
	{ id: "toggle-inspector", labelKey: "shell.shortcuts.label.toggleDetails" },
	{ id: "toggle-terminal" },
	{ id: "toggle-diff" },
	{ id: "toggle-browser-devtools" },
];

const PROJECT_SPECS: readonly ForkShortcutSpec[] = [
	{ id: "project-tab-board" },
	{ id: "project-tab-map" },
	{ id: "project-tab-studio" },
	{ id: "project-tab-crew" },
	{ id: "project-tab-specs" },
	{ id: "project-tab-settings" },
	{ id: "open-orchestrator", labelKey: "shell.shortcuts.label.openLeadChat" },
];

const NAVIGATION_SPECS: readonly ForkShortcutSpec[] = [
	{ id: "go-home" },
	{ id: "go-needs-you" },
	{ id: "go-plans" },
	{ id: "history-back", labelKey: "shell.shortcuts.label.back" },
	{ id: "history-forward", labelKey: "shell.shortcuts.label.forward" },
	{ id: "jump-to-session", labelKey: "shell.shortcuts.label.sessionRange" },
	{ id: "previous-session" },
	{ id: "next-session" },
	{ id: "previous-attention-session", labelKey: "shell.shortcuts.label.previousNeedsYou" },
	{ id: "next-attention-session", labelKey: "shell.shortcuts.label.nextNeedsYou" },
	{ id: "previous-tab" },
	{ id: "next-tab" },
];

const SESSION_SPECS: readonly ForkShortcutSpec[] = [
	{ id: "find-in-chat" },
	{ id: "add-selection-to-chat" },
	{ id: "new-shell-terminal" },
	{ id: "split-shell-terminal" },
	{ id: "split-shell-terminal-down" },
	{ id: "close-shell-terminal" },
	{ id: "reopen-closed-tab" },
	{ id: "archive-session" },
	{ id: "open-in-editor" },
	{ id: "copy-session-path", labelKey: "shell.shortcuts.label.copyPath" },
	{ id: "model-picker" },
	{ id: "dictate" },
];

function displayCap(key: string): string {
	if (key === "1-9") return "1–9";
	if (key === "Enter") return "↵";
	if (key === "Esc") return "esc";
	return key;
}

function searchText(value: string): string {
	return value
		.toLowerCase()
		.replace(/\s\+\s/g, " ")
		.replace(/\+\+/g, " plus ")
		.replace(/^\+|(?<=\s)\+|\+(?=\s|$)/g, " plus ")
		.replace(/\+/g, " ")
		.replace(/command|cmd|⌘/g, " meta ")
		.replace(/control|ctrl|⌃/g, " ctrl ")
		.replace(/option|opt|alt|⌥/g, " alt ")
		.replace(/shift|⇧/g, " shift ")
		.replace(/↵/g, " enter ")
		.replace(/escape/g, " esc ")
		.trim();
}

function rowHaystack(row: ForkShortcutRow, sectionTitle: string): string {
	const keys = row.bindings
		.map((chord) => `${chord.map(displayCap).join(" ")} ${chord.join(" ")} ${shortcutKeysDescription(chord)}`)
		.join(" ");
	return searchText(`${row.label} ${sectionTitle} ${keys}`);
}

function buildRowsFromSpecs(
	specs: readonly ForkShortcutSpec[],
	t: TFunction,
	isMac: boolean,
	overrides: KeybindingOverrides,
	developerMode: boolean,
): ForkShortcutRow[] {
	const rows: ForkShortcutRow[] = [];
	for (const spec of specs) {
		if (spec.id === "dictate" && !developerMode) continue;
		const effective = effectiveShortcutBindings(spec.id, isMac, overrides).map((binding) =>
			shortcutBindingKeys(binding, isMac),
		);
		const bindings = spec.includeBareQuestion ? [["?"], ...effective] : effective;
		rows.push({
			id: spec.id,
			label: t(spec.labelKey ?? shortcutLabelKeys[spec.id]),
			bindings,
		});
	}
	return rows;
}

function buildContextualRows(
	t: TFunction,
	isMac: boolean,
	chatSendKeyMode: ChatSendKeyMode,
	chatFollowUpMode: ChatFollowUpMode,
): ForkShortcutRow[] {
	const primary = isMac ? "⌘" : "Ctrl";
	const sendBinding: readonly string[] = chatSendKeyMode === "mod-enter" ? [primary, "Enter"] : ["Enter"];
	const followUpRows: ForkShortcutRow[] =
		chatFollowUpMode === "steer"
			? [
					{ id: "context:steer", label: t("shortcut.context.steer"), bindings: [sendBinding] },
					...(chatSendKeyMode === "enter"
						? [{ id: "context:queue", label: t("shortcut.context.queue"), bindings: [[primary, "Enter"]] }]
						: []),
				]
			: chatSendKeyMode === "enter"
				? [{ id: "context:steer", label: t("shortcut.context.steer"), bindings: [[primary, "Enter"]] }]
				: [];

	return [
		{ id: "context:send", label: t("shortcut.context.send"), bindings: [sendBinding] },
		...followUpRows,
		{ id: "context:stop", label: t("shortcut.context.stop"), bindings: [["Esc"]] },
		{
			id: "context:find",
			label: t("shell.shortcuts.label.findTerminalOrPreview"),
			bindings: [[primary, "F"]],
		},
		{ id: "context:save", label: t("shortcut.context.save"), bindings: [[primary, "S"]] },
		{ id: "context:reload", label: t("shell.shortcuts.label.reloadPreview"), bindings: [[primary, "R"]] },
	];
}

export function buildForkShortcutColumns(
	t: TFunction,
	isMac: boolean,
	overrides: KeybindingOverrides,
	options: {
		developerMode: boolean;
		chatSendKeyMode: ChatSendKeyMode;
		chatFollowUpMode: ChatFollowUpMode;
	},
): ForkShortcutSection[][] {
	const col1: ForkShortcutSection[] = [
		{
			id: "general",
			title: t("shell.shortcuts.section.general"),
			rows: buildRowsFromSpecs(GENERAL_SPECS, t, isMac, overrides, options.developerMode),
		},
		{
			id: "panels",
			title: t("shell.shortcuts.section.panels"),
			rows: buildRowsFromSpecs(PANELS_SPECS, t, isMac, overrides, options.developerMode),
		},
		{
			id: "project",
			title: t("shell.shortcuts.section.project"),
			rows: buildRowsFromSpecs(PROJECT_SPECS, t, isMac, overrides, options.developerMode),
		},
	];
	const col2: ForkShortcutSection[] = [
		{
			id: "navigation",
			title: t("shell.shortcuts.section.navigation"),
			rows: buildRowsFromSpecs(NAVIGATION_SPECS, t, isMac, overrides, options.developerMode),
		},
	];
	const col3: ForkShortcutSection[] = [
		{
			id: "session",
			title: t("shell.shortcuts.section.session"),
			rows: buildRowsFromSpecs(SESSION_SPECS, t, isMac, overrides, options.developerMode),
		},
		{
			id: "context",
			title: t("shell.shortcuts.section.context"),
			rows: buildContextualRows(t, isMac, options.chatSendKeyMode, options.chatFollowUpMode),
		},
	];
	return [col1, col2, col3];
}

function ShortcutRowView({ row }: { row: ForkShortcutRow }) {
	const { t } = useTranslation();
	return (
		<div className="bhq-kshe-row" data-shortcut-row={row.id}>
			<span className="bhq-kshe-label">{row.label}</span>
			{row.bindings.length === 0 ? (
				<span className="shrink-0 text-caption text-muted-foreground">{t("shortcut.unassigned")}</span>
			) : (
				<span className="bhq-kshe-bindings" data-slot="shortcut-bindings">
					{row.bindings.map((chord, index) => (
						<span key={`${chord.join("+")}-${index}`} className="bhq-kshe-chord">
							{index > 0 ? (
								<span className="bhq-key-or" aria-hidden="true">
									{t("shell.shortcuts.or")}
								</span>
							) : null}
							<span className="bhq-kshe-chord" aria-hidden="true">
								{chord.map((key, keyIndex) => {
									const cap = displayCap(key);
									return (
										<kbd
											key={`${key}-${keyIndex}`}
											className={cap.length > 1 ? "bhq-key-cap bhq-key-cap--wide" : "bhq-key-cap"}
										>
											{cap}
										</kbd>
									);
								})}
							</span>
							<span className="sr-only">{shortcutKeysDescription(chord)}</span>
						</span>
					))}
				</span>
			)}
		</div>
	);
}

export interface ForkKeyboardShortcutsDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCustomize?: () => void;
	isMac?: boolean;
}

export const ForkKeyboardShortcutsDialog = memo(function ForkKeyboardShortcutsDialog({
	open,
	onOpenChange,
	onCustomize,
	isMac = isMacPlatform(),
}: ForkKeyboardShortcutsDialogProps) {
	const { t } = useTranslation();
	const restoreFocusOnClose = useRestoreFocusOnClose(open);
	const customizingRef = useRef(false);
	const [query, setQuery] = useState("");

	useEffect(() => {
		if (!open) setQuery("");
	}, [open]);

	useShortcutSheetBareKey(() => {
		if (!open && isDialogOrMenuOpen()) return;
		onOpenChange(!open);
	}, true);

	const overrides = useKeybindingsStore((state) => state.overrides);
	const developerMode = useUiStore((state) => state.developerMode);
	const chatSendKeyMode = useUiStore((state) => state.chatSendKeyMode);
	const chatFollowUpMode = useUiStore((state) => state.chatFollowUpMode);

	const columns = useMemo(
		() =>
			buildForkShortcutColumns(t, isMac, overrides, { developerMode, chatSendKeyMode, chatFollowUpMode }).map((col) =>
				col.map((section) => ({
					...section,
					rows: section.rows.map((row) => ({ ...row, haystack: rowHaystack(row, section.title) })),
				})),
			),
		[chatFollowUpMode, chatSendKeyMode, developerMode, isMac, overrides, t],
	);

	const totalCount = useMemo(
		() => columns.reduce((sum, col) => sum + col.reduce((inner, section) => inner + section.rows.length, 0), 0),
		[columns],
	);

	const shownColumns = useMemo(() => {
		const needles = searchText(query).split(/\s+/).filter(Boolean);
		if (needles.length === 0) return columns;
		return columns.map((col) =>
			col
				.map((section) => ({
					...section,
					rows: section.rows.filter((row) => {
						const haystack = row.haystack ?? rowHaystack(row, section.title);
						const words = haystack.split(/\s+/);
						return needles.every((needle) =>
							needle.length === 1 ? words.some((word) => word.startsWith(needle)) : haystack.includes(needle),
						);
					}),
				}))
				.filter((section) => section.rows.length > 0),
		);
	}, [columns, query]);

	const visibleCount = useMemo(
		() => shownColumns.reduce((sum, col) => sum + col.reduce((inner, section) => inner + section.rows.length, 0), 0),
		[shownColumns],
	);

	const helpBinding = effectiveShortcutBindings("keyboard-shortcuts", isMac, overrides)[0];
	const helpChordLabel = helpBinding
		? shortcutBindingKeys(helpBinding, isMac).join(isMac ? "" : "+")
		: isMac
			? "⌘/"
			: "Ctrl+/";
	const readoutText = `? ${t("shell.shortcuts.or")} ${helpChordLabel} · ${t("shell.shortcuts.keysCount", { count: totalCount })}`;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				showCloseButton={false}
				data-bhq-shortcut-sheet="true"
				data-testid="fork-shortcuts-dialog"
				className="bhq-kshe-dialog"
				onCloseAutoFocus={(event) => {
					if (!customizingRef.current) {
						restoreFocusOnClose(event);
						return;
					}
					customizingRef.current = false;
					event.preventDefault();
					requestAnimationFrame(() =>
						document.querySelector<HTMLInputElement>('[data-section="keyboard-shortcuts"] input[type="search"]')?.focus(),
					);
				}}
			>
				<div className="bhq-kshe-header">
					<div className="bhq-kshe-heading">
						<DialogTitle>{t("shell.shortcuts.title")}</DialogTitle>
						<DialogDescription className="sr-only">{t("shell.shortcuts.description")}</DialogDescription>
						<p className="bhq-kshe-readout" data-bhq-readout="" data-testid="fork-shortcuts-readout">
							{readoutText}
						</p>
					</div>

					<div className="bhq-kshe-search-wrap">
						<Search className="bhq-kshe-search-icon size-icon-sm" aria-hidden="true" />
						<Input
							type="search"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder={t("shell.shortcuts.searchPlaceholder")}
							aria-label={t("shell.shortcuts.searchPlaceholder")}
							className="bhq-kshe-search-input"
						/>
					</div>

					{onCustomize ? (
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								customizingRef.current = true;
								onCustomize();
							}}
						>
							{t("shortcut.customize")}
						</Button>
					) : null}

					<CloseButton aria-label={t("common.close")} size="icon-sm" onClick={() => onOpenChange(false)} />
				</div>

				<div className="bhq-kshe-scroll">
					{visibleCount === 0 ? (
						<p className="bhq-kshe-empty" role="status">
							{t("shortcut.noMatching")}
						</p>
					) : (
						<div className="bhq-kshe-grid" data-testid="fork-shortcuts-grid">
							{shownColumns.map((col, colIndex) => (
								<div key={colIndex} className="bhq-kshe-col">
									{col.map((section) => (
										<section
											key={section.id}
											role="group"
											aria-labelledby={`bhq-kshe-sec-${section.id}`}
											className="bhq-kshe-section"
											data-shortcut-section={section.id}
										>
											<h2 id={`bhq-kshe-sec-${section.id}`} className="bhq-kshe-sec-title">
												{section.title}
											</h2>
											{section.rows.map((row) => (
												<ShortcutRowView key={row.id} row={row} />
											))}
										</section>
									))}
								</div>
							))}
						</div>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
});
