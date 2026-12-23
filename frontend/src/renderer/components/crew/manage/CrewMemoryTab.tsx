// Fork addition (Crew). Memory tab of the Crew page: numbered M-n notes with
// pin/edit/archive/delete rendered through the shared shell menu model, an
// Archived toggle, and the PM's read-only records (Decisions / Changes / Features)
// with Export to docs/.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	Archive,
	ChevronDown,
	ChevronRight,
	Ellipsis,
	Lock,
	Pin,
	Plus,
} from "@/components/app-icons";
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
import { buildCrewMemoryNoteMenuModel } from "../../../lib/shell/menus";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import { SPECS_QUERY_ROOT, useSpecsClient, useSpecsTree } from "../../../lib/specs/specs-client";
import type { CrewMemoryNote, CrewRecord } from "../../../types/crew";
import { BridgePanel } from "../../fork/BridgePanel";
import { MenuEntries } from "../../menu-model";
import { ShellDropdownMenuScope, toMenuEntries } from "../../shell/menus";
import { FileDown } from "../../shell/shell-icons";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../ui/dropdown-menu";
import { Input } from "../../ui/input";
import { Pressable } from "../../ui/pressable";
import { CrewFace } from "../CrewFace";

type RecordTab = "decision" | "change" | "feature";

const PM_FACE_MEMBER = { look: "gold.pianist" } as const;
const EMPTY_NOTES: readonly CrewMemoryNote[] = [];
const EMPTY_RECORDS: readonly CrewRecord[] = [];

export function CrewMemoryTab({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const inShell = shellEnabled();
	const memoryQuery = useCrewMemory(projectId, true);
	const createMemory = useCreateCrewMemory(projectId);
	const updateMemory = useUpdateCrewMemory(projectId);
	const deleteMemory = useDeleteCrewMemory(projectId);
	const recordsQuery = useCrewRecords(projectId);
	const exportRecords = useExportCrewRecords(projectId);
	const specsClient = useSpecsClient();
	const specsTree = useSpecsTree(projectId, true);
	const queryClient = useQueryClient();
	const featuresMovedToSpecs = (specsTree.data?.highestFeatureId ?? 0) > 0;
	const moveFeaturesMutation = useMutation({
		mutationFn: async () => {
			if (!specsClient.moveCrewFeatures) return null;
			return specsClient.moveCrewFeatures(projectId);
		},
		onSuccess: (res) => {
			void queryClient.invalidateQueries({ queryKey: [...SPECS_QUERY_ROOT, projectId] });
			if (res) setExportNotice(t("specs.movedNotice", { count: res.movedCount }));
		},
		onError: (err) => setExportNotice(apiErrorMessage(err, t("specs.action.moveCrewFeatures"))),
	});

	const [showArchived, setShowArchived] = useState(false);
	const [adding, setAdding] = useState(false);
	const [newNoteText, setNewNoteText] = useState("");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editText, setEditText] = useState("");
	const [recordTab, setRecordTab] = useState<RecordTab>("decision");
	const [exportNotice, setExportNotice] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const allNotes = memoryQuery.data ?? EMPTY_NOTES;
	const { activeNotes, archivedNotes } = useMemo(() => {
		const active: CrewMemoryNote[] = [];
		const archived: CrewMemoryNote[] = [];
		for (const note of allNotes) {
			if (note.archived) archived.push(note);
			else active.push(note);
		}
		return { activeNotes: active, archivedNotes: archived };
	}, [allNotes]);

	const allRecords = recordsQuery.data ?? EMPTY_RECORDS;
	const { decisions, changes, features } = useMemo(() => {
		const grouped = { decision: [] as CrewRecord[], change: [] as CrewRecord[], feature: [] as CrewRecord[] };
		for (const record of allRecords) {
			if (record.kind === "decision" || record.kind === "change" || record.kind === "feature") {
				grouped[record.kind].push(record);
			}
		}
		return { decisions: grouped.decision, changes: grouped.change, features: grouped.feature };
	}, [allRecords]);
	const visibleRecords: CrewRecord[] =
		recordTab === "decision" ? decisions : recordTab === "change" ? changes : features;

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
			setExportNotice(t("crew.manage.exportedFiles", { count: files.length }));
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const formatRecordStatus = (rec: CrewRecord): string => {
		if (!rec.decidedBy) return rec.status;
		if (inShell && rec.status === "decided") {
			if (rec.decidedBy === "user") return t("crew.memory.decidedByYou");
			if (rec.decidedBy === "crew") return t("crew.memory.decidedByCrew");
		}
		return t("crew.memory.decidedByOther", { status: rec.status, by: rec.decidedBy });
	};

	const runQuickMutation = async (fn: () => Promise<unknown>) => {
		setError(null);
		try {
			await fn();
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const renderNoteRow = (note: CrewMemoryNote) => {
		const isEditing = editingId === note.id;
		const togglePin = () => void runQuickMutation(() => updateMemory.mutateAsync({ noteId: note.id, pinned: !note.pinned }));
		const sourceTag =
			note.source === "pm"
				? note.sourceRecordCode
					? `PM · ${note.sourceRecordCode}`
					: "PM"
				: t("crew.manage.sourceYou");

		const noteMenuEntries = toMenuEntries(
			buildCrewMemoryNoteMenuModel({
				pinned: note.pinned,
				archived: note.archived,
				onTogglePin: togglePin,
				onEdit: () => {
					setEditingId(note.id);
					setEditText(note.text);
				},
				onToggleArchive: () => void runQuickMutation(() => updateMemory.mutateAsync({ noteId: note.id, archived: !note.archived })),
				onDelete: () => void runQuickMutation(() => deleteMemory.mutateAsync(note.id)),
			}),
			t,
		);

		return (
			<div
				key={note.id}
				data-crew-memory-note={note.id}
				data-pinned={note.pinned ? "true" : undefined}
				className="bhq-crew-nt"
			>
				<Button
					type="button"
					variant="quiet"
					size="icon-xs"
					aria-label={note.pinned ? t("shell.unpin") : t("shell.pin")}
					data-pinned={note.pinned ? "true" : undefined}
					onClick={togglePin}
					className="bhq-crew-pin-btn"
				>
					<Pin className="size-icon-sm" aria-hidden="true" />
				</Button>
				<span className="bhq-crew-code">{note.code}</span>
				{isEditing ? (
					<form
						className="flex min-w-0 flex-1 items-center gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							void handleEditSave(note.id);
						}}
					>
						<Input
							value={editText}
							onChange={(e) => setEditText(e.target.value)}
							maxLength={1000}
							autoFocus
							className="h-7 min-w-0 flex-1"
						/>
						<Button type="submit" variant="primary" size="xs">
							{t("common.save")}
						</Button>
						<Button type="button" variant="secondary" size="xs" onClick={() => setEditingId(null)}>
							{t("common.cancel")}
						</Button>
					</form>
				) : (
					<div className="bhq-crew-note-text" data-archived={note.archived ? "true" : undefined}>
						{note.text}
					</div>
				)}
				<span className="bhq-crew-chip" data-tone="muted">
					{sourceTag}
				</span>
				<span className="bhq-crew-age">{formatTimeTerse(note.updatedAt)}</span>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							type="button"
							variant="quiet"
							size="icon-xs"
							aria-label={t("crew.manage.noteActions", { code: note.code })}
						>
							<Ellipsis className="size-icon-sm" aria-hidden="true" />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						<ShellDropdownMenuScope>
							<MenuEntries entries={noteMenuEntries} />
						</ShellDropdownMenuScope>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		);
	};

	return (
		<div data-testid="crew-manage-memory">
			<div className="bhq-crew-tb">
				<span className="bhq-crew-hint">
					{inShell ? t("crew.manage.memorySessionsHint") : t("crew.manage.memoryHint")}
				</span>
				<Button type="button" variant="primary" size="sm" onClick={() => setAdding(true)}>
					<Plus className="size-icon-sm" aria-hidden="true" />
					<span>{t("crew.manage.addNote")}</span>
				</Button>
			</div>

			{error ? (
				<p role="alert" className="mb-3 text-xs text-destructive">
					{error}
				</p>
			) : null}

			{adding ? (
				<BridgePanel className="bhq-crew-inline-form" faceClassName="bhq-crew-inline-form-face">
					<form onSubmit={(e) => void handleAdd(e)} className="flex items-center gap-2">
						<Input
							aria-label={t("crew.manage.addNotePlaceholder")}
							value={newNoteText}
							onChange={(e) => setNewNoteText(e.target.value)}
							maxLength={1000}
							autoFocus
							placeholder={t("crew.manage.addNotePlaceholder")}
							className="min-w-0 flex-1"
						/>
						<Button type="button" variant="secondary" size="sm" onClick={() => setAdding(false)}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" variant="primary" size="sm" disabled={createMemory.isPending || !newNoteText.trim()}>
							{t("common.save")}
						</Button>
					</form>
				</BridgePanel>
			) : null}

			{activeNotes.length === 0 ? (
				<BridgePanel faceClassName="bhq-crew-empty">
					<p>{t("crew.manage.memoryEmpty")}</p>
				</BridgePanel>
			) : (
				<BridgePanel faceClassName="bhq-crew-list">
					{activeNotes.map((note) => renderNoteRow(note))}
				</BridgePanel>
			)}

			{archivedNotes.length > 0 ? (
				<div>
					<Pressable
						aria-expanded={showArchived}
						onClick={() => setShowArchived((v) => !v)}
						className="bhq-crew-arch-toggle"
					>
						<Archive className="size-icon-sm text-passive" aria-hidden="true" />
						<span>{t("crew.manage.archivedCount", { count: archivedNotes.length })}</span>
						{showArchived ? (
							<ChevronDown className="size-icon-xs text-passive" aria-hidden="true" />
						) : (
							<ChevronRight className="size-icon-xs text-passive" aria-hidden="true" />
						)}
					</Pressable>
					{showArchived ? (
						<BridgePanel className="mt-2" faceClassName="bhq-crew-list">
							{archivedNotes.map((note) => renderNoteRow(note))}
						</BridgePanel>
					) : null}
				</div>
			) : null}

			<div className="bhq-crew-rh2" data-testid="crew-pm-records-header">
				<CrewFace member={PM_FACE_MEMBER} size="sm" />
				<h3 className="bhq-crew-rh2-title">{t("crew.manage.pmRecordsTitle")}</h3>
				<span
					title={t("crew.manage.readOnlyRecords")}
					aria-label={t("crew.manage.readOnlyRecords")}
					className="inline-flex text-passive"
				>
					<Lock className="size-icon-xs" aria-hidden="true" />
				</span>
				<div role="tablist" aria-label={t("crew.manage.pmRecordsTitle")} className="bhq-crew-segg">
					{(
						[
							["decision", t("crew.manage.recordsDecisions"), decisions.length],
							["change", t("crew.manage.recordsChanges"), changes.length],
							["feature", t("crew.manage.recordsFeatures"), features.length],
						] as const
					).map(([id, label, count]) => (
						<Pressable
							key={id}
							role="tab"
							aria-selected={recordTab === id}
							onClick={() => setRecordTab(id)}
							className="bhq-crew-segg-btn"
						>
							<span>{label}</span>
							<span className="bhq-crew-segg-count">{count}</span>
						</Pressable>
					))}
				</div>
				<div className="bhq-crew-rh2-right">
					{recordTab === "feature" && featuresMovedToSpecs ? (
						<Badge variant="outline" data-testid="crew-features-moved-badge">
							{t("specs.movedToSpecsBadge")}
						</Badge>
					) : recordTab === "feature" && features.length > 0 && specsClient.moveCrewFeatures ? (
						<Button
							type="button"
							variant="secondary"
							size="sm"
							disabled={moveFeaturesMutation.isPending}
							data-testid="crew-move-features-to-specs"
							onClick={() => moveFeaturesMutation.mutate()}
						>
							<span>{t("specs.action.moveCrewFeatures")}</span>
						</Button>
					) : null}
					<Button
						type="button"
						variant="secondary"
						size="sm"
						disabled={exportRecords.isPending}
						onClick={() => void handleExport()}
					>
						<FileDown className="size-icon-sm" aria-hidden="true" />
						<span>{t("crew.manage.exportToDocs")}</span>
					</Button>
				</div>
			</div>

			{exportNotice ? <p className="mb-2 text-xs text-muted-foreground">{exportNotice}</p> : null}

			{visibleRecords.length === 0 ? (
				<BridgePanel faceClassName="bhq-crew-empty" data-testid="crew-pm-records">
					<p>{t("crew.manage.recordsEmpty")}</p>
				</BridgePanel>
			) : (
				<BridgePanel faceClassName="bhq-crew-list" data-testid="crew-pm-records">
					{visibleRecords.map((rec) => (
						<div key={rec.id} data-crew-record={rec.id} className="bhq-crew-rr2">
							<span className="bhq-crew-code">{rec.code}</span>
							<span className="bhq-crew-rr2-title">{rec.title}</span>
							<span className="bhq-crew-rr2-status">{formatRecordStatus(rec)}</span>
						</div>
					))}
				</BridgePanel>
			)}
		</div>
	);
}
