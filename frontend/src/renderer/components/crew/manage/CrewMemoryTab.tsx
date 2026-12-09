// Fork addition (Crew). Memory tab of the Crew page: numbered M-n notes with
// pin/edit/archive/delete, an Archived toggle, and the PM's read-only records
// (Decisions / Changes / Features) with Export to docs/.

import { type FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	useCreateCrewMemory,
	useCrewMemory,
	useCrewRecords,
	useDeleteCrewMemory,
	useExportCrewRecords,
	useUpdateCrewMemory,
} from "../../../hooks/useCrew";
import { apiErrorMessage } from "../../../lib/api-client";
import { formatTimeTerse } from "../../../lib/format-time";
import { cn } from "../../../lib/utils";
import type { CrewMemoryNote, CrewRecord } from "../../../types/crew";
import { ShellIcons } from "../../shell/shell-icons";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../../ui/dropdown-menu";

type RecordTab = "decision" | "change" | "feature";

export function CrewMemoryTab({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const memoryQuery = useCrewMemory(projectId, true);
	const createMemory = useCreateCrewMemory(projectId);
	const updateMemory = useUpdateCrewMemory(projectId);
	const deleteMemory = useDeleteCrewMemory(projectId);
	const recordsQuery = useCrewRecords(projectId);
	const exportRecords = useExportCrewRecords(projectId);

	const [showArchived, setShowArchived] = useState(false);
	const [adding, setAdding] = useState(false);
	const [newNoteText, setNewNoteText] = useState("");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editText, setEditText] = useState("");
	const [recordTab, setRecordTab] = useState<RecordTab>("decision");
	const [exportNotice, setExportNotice] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const allNotes = memoryQuery.data ?? [];
	const activeNotes = useMemo(() => allNotes.filter((n) => !n.archived), [allNotes]);
	const archivedNotes = useMemo(() => allNotes.filter((n) => n.archived), [allNotes]);

	const allRecords = recordsQuery.data ?? [];
	const decisions = useMemo(() => allRecords.filter((r) => r.kind === "decision"), [allRecords]);
	const changes = useMemo(() => allRecords.filter((r) => r.kind === "change"), [allRecords]);
	const features = useMemo(() => allRecords.filter((r) => r.kind === "feature"), [allRecords]);
	const visibleRecords: CrewRecord[] = recordTab === "decision" ? decisions : recordTab === "change" ? changes : features;

	const handleAdd = async (event: FormEvent) => {
		event.preventDefault();
		const text = newNoteText.trim();
		if (!text) return;
		setError(null);
		try {
			await createMemory.mutateAsync({ text });
			setNewNoteText("");
			setAdding(false);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const handleEditSave = async (noteId: string) => {
		const text = editText.trim();
		if (!text) return;
		setError(null);
		try {
			await updateMemory.mutateAsync({ noteId, text });
			setEditingId(null);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const handleExport = async () => {
		setError(null);
		setExportNotice(null);
		try {
			const files = await exportRecords.mutateAsync(undefined);
			setExportNotice(
				t("crew.manage.exportedFiles", {
					count: files.length,
					defaultValue: "Exported {{count}} files to docs/crew/.",
				}),
			);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const renderNoteRow = (note: CrewMemoryNote, idx: number) => {
		const isEditing = editingId === note.id;
		const sourceTag =
			note.source === "pm"
				? note.sourceRecordCode
					? `PM · ${note.sourceRecordCode}`
					: "PM"
				: t("crew.manage.sourceYou", "You");
		return (
			<div
				key={note.id}
				data-crew-memory-note={note.id}
				data-pinned={note.pinned ? "true" : undefined}
				className={cn(
					"flex min-h-[48px] items-center gap-3 px-[14px] py-2",
					idx > 0 && "border-t border-border",
					note.archived && "opacity-65",
				)}
			>
				<button
					type="button"
					aria-label={note.pinned ? t("shell.unpin", "Unpin") : t("shell.pin", "Pin")}
					onClick={() => void updateMemory.mutateAsync({ noteId: note.id, pinned: !note.pinned })}
					className={cn(
						"grid size-5 shrink-0 place-items-center rounded-[5px] hover:bg-accent",
						note.pinned ? "text-[var(--shell-row-text)]" : "text-transparent hover:text-muted-foreground",
					)}
				>
					<ShellIcons.Pin size={14} />
				</button>
				<span className="w-[34px] shrink-0 font-mono text-[11.5px] text-[var(--shell-faint)]">{note.code}</span>
				{isEditing ? (
					<form
						className="flex min-w-0 flex-1 items-center gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							void handleEditSave(note.id);
						}}
					>
						<input
							value={editText}
							onChange={(e) => setEditText(e.target.value)}
							maxLength={1000}
							autoFocus
							className="h-7 min-w-0 flex-1 rounded-[6px] bg-background px-2 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
						/>
						<button type="submit" className="shell-btn-accent flex h-7 items-center rounded-[6px] px-2.5 text-[12px] font-medium">
							{t("common.save", "Save")}
						</button>
						<button type="button" onClick={() => setEditingId(null)} className="shell-btn-secondary flex h-7 items-center rounded-[6px] px-2.5 text-[12px] font-medium">
							{t("common.cancel", "Cancel")}
						</button>
					</form>
				) : (
					<div className="min-w-0 flex-1 text-[13px] font-[450] text-[var(--shell-row-text)]">{note.text}</div>
				)}
				<span className="inline-flex h-5 shrink-0 items-center rounded-[5px] bg-[var(--shell-surface-raised,var(--accent))] px-[7px] text-[11px] font-medium text-muted-foreground">
					{sourceTag}
				</span>
				<span className="shell-tabular w-[30px] shrink-0 text-right text-[12px] text-[var(--shell-faint)]">
					{formatTimeTerse(note.updatedAt)}
				</span>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button
							type="button"
							aria-label={t("crew.manage.noteActions", { code: note.code, defaultValue: "Actions for {{code}}" })}
							className="grid size-6 shrink-0 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<ShellIcons.Ellipsis size={14} />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<DropdownMenuItem onSelect={() => void updateMemory.mutateAsync({ noteId: note.id, pinned: !note.pinned })}>
							{note.pinned ? t("shell.unpin", "Unpin") : t("shell.pin", "Pin")}
						</DropdownMenuItem>
						<DropdownMenuItem
							onSelect={() => {
								setEditingId(note.id);
								setEditText(note.text);
							}}
						>
							{t("crew.settings.edit", "Edit")}
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => void updateMemory.mutateAsync({ noteId: note.id, archived: !note.archived })}>
							{note.archived ? t("crew.manage.unarchive", "Restore") : t("shell.archive", "Archive")}
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							onSelect={() => void deleteMemory.mutateAsync(note.id)}
							className="text-destructive focus:text-destructive"
						>
							{t("common.delete", "Delete")}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		);
	};

	return (
		<div data-testid="crew-manage-memory">
			<div className="mb-2.5 mt-[18px] flex items-center gap-2">
				<span className="flex-1 text-[12.5px] font-[450] text-muted-foreground">
					{t(
						"crew.manage.memoryHint",
						"Notes the crew keeps between jobs. Pinned ones always reach every member; your rules come first.",
					)}
				</span>
				<button
					type="button"
					onClick={() => setAdding(true)}
					className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
				>
					<ShellIcons.Plus size={13} />
					<span>{t("crew.manage.addNote", "Add note")}</span>
				</button>
			</div>

			{error ? (
				<p role="alert" className="mb-3 rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
					{error}
				</p>
			) : null}

			{adding ? (
				<form onSubmit={(e) => void handleAdd(e)} className="shell-card mb-3 flex items-center gap-2 rounded-[10px] p-3 shadow-[0_0_0_1px_var(--border)]">
					<input
						aria-label={t("crew.manage.addNotePlaceholder", "What should the crew remember?")}
						value={newNoteText}
						onChange={(e) => setNewNoteText(e.target.value)}
						maxLength={1000}
						autoFocus
						placeholder={t("crew.manage.addNotePlaceholder", "What should the crew remember?")}
						className="h-8 min-w-0 flex-1 rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
					/>
					<button type="button" onClick={() => setAdding(false)} className="shell-btn-secondary flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium">
						{t("common.cancel", "Cancel")}
					</button>
					<button type="submit" disabled={createMemory.isPending || !newNoteText.trim()} className="shell-btn-accent flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-50">
						{t("common.save", "Save")}
					</button>
				</form>
			) : null}

			{activeNotes.length === 0 ? (
				<p className="shell-card rounded-[10px] px-4 py-6 text-center text-[13px] text-[var(--shell-faint)]">
					{t("crew.manage.memoryEmpty", "No crew memory notes yet.")}
				</p>
			) : (
				<div className="shell-card overflow-hidden rounded-[10px]">
					{activeNotes.map((note, idx) => renderNoteRow(note, idx))}
				</div>
			)}

			{archivedNotes.length > 0 ? (
				<div className="mt-2">
					<button
						type="button"
						onClick={() => setShowArchived((v) => !v)}
						className="px-0.5 text-[12px] text-[var(--shell-faint)] hover:text-muted-foreground"
					>
						{t("crew.manage.archivedCount", { count: archivedNotes.length, defaultValue: "Archived {{count}}" })}
					</button>
					{showArchived ? (
						<div className="shell-card mt-2 overflow-hidden rounded-[10px]">
							{archivedNotes.map((note, idx) => renderNoteRow(note, idx))}
						</div>
					) : null}
				</div>
			) : null}

			<div className="mb-2.5 mt-[26px] flex flex-wrap items-center gap-2">
				<h3 className="text-[13.5px] font-semibold text-foreground">
					{t("crew.manage.pmRecordsTitle", "From the PM's records")}
				</h3>
				<div className="ml-1 inline-flex rounded-[8px] bg-background p-0.5 shadow-[inset_0_0_0_1px_var(--border)]">
					{(
						[
							["decision", t("crew.manage.recordsDecisions", "Decisions"), decisions.length],
							["change", t("crew.manage.recordsChanges", "Changes"), changes.length],
							["feature", t("crew.manage.recordsFeatures", "Features"), features.length],
						] as const
					).map(([id, label, count]) => (
						<button
							key={id}
							type="button"
							onClick={() => setRecordTab(id)}
							className={cn(
								"inline-flex h-6 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px]",
								recordTab === id ? "bg-accent text-foreground" : "text-muted-foreground",
							)}
						>
							<span>{label}</span>
							<span className="shell-tabular text-[var(--shell-faint)]">{count}</span>
						</button>
					))}
				</div>
				<span className="flex-1" />
				<button
					type="button"
					disabled={exportRecords.isPending}
					onClick={() => void handleExport()}
					className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent disabled:opacity-50"
				>
					<ShellIcons.FileDown size={13} />
					<span>{t("crew.manage.exportToDocs", "Export to docs/")}</span>
				</button>
			</div>

			{exportNotice ? <p className="mb-2 text-[12px] text-muted-foreground">{exportNotice}</p> : null}

			{visibleRecords.length === 0 ? (
				<p className="shell-card rounded-[10px] px-4 py-4 text-center text-[12.5px] text-[var(--shell-faint)]">
					{t("crew.manage.recordsEmpty", "No records in this category yet.")}
				</p>
			) : (
				<div className="shell-card overflow-hidden rounded-[10px]">
					{visibleRecords.map((rec, idx) => (
						<div
							key={rec.id}
							className={cn(
								"flex min-h-[40px] items-center gap-3 px-[14px] py-2",
								idx > 0 && "border-t border-border",
							)}
						>
							<span className="w-[34px] shrink-0 font-mono text-[11.5px] text-[var(--shell-faint)]">{rec.code}</span>
							<span className="min-w-0 flex-1 truncate text-[13px] font-[450] text-[var(--shell-row-text)]">{rec.title}</span>
							<span className="shrink-0 text-[12px] text-[var(--shell-faint)]">
								{rec.decidedBy ? `${rec.status} · by ${rec.decidedBy}` : rec.status}
							</span>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
