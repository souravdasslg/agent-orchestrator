// Fork addition (Crew). Context tab of the Crew page: pinned files and links
// with drag-handle reorder, keyboard Move up/down in the ⋯ menu, and add/edit form.

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSaveCrewProfile } from "../../../hooks/useCrew";
import { apiErrorMessage } from "../../../lib/api-client";
import { cn } from "../../../lib/utils";
import type { CrewContextItem, CrewContextItemInput, CrewProfile } from "../../../types/crew";
import { ShellIcons } from "../../shell/shell-icons";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../../ui/dropdown-menu";

function contextIcon(item: CrewContextItem) {
	if (item.kind === "file") {
		const isCode = /\.(ts|tsx|js|jsx|go|py|rs|json|yaml|yml|sql)$/i.test(item.target);
		return isCode ? <ShellIcons.FileCode2 size={15} /> : <ShellIcons.FileText size={15} />;
	}
	if (item.linkKind === "figma") return <ShellIcons.PenTool size={15} />;
	if (item.linkKind === "github") return <ShellIcons.Bug size={15} />;
	return <ShellIcons.Link size={15} />;
}

export function CrewContextTab({ projectId, profile }: { projectId: string; profile: CrewProfile }) {
	const { t } = useTranslation();
	const save = useSaveCrewProfile(projectId);
	const [editing, setEditing] = useState<{ index: number | null; kind: "file" | "link"; item: CrewContextItemInput } | null>(null);
	const [dragIndex, setDragIndex] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);

	const persistItems = async (nextItems: CrewContextItemInput[]) => {
		setError(null);
		try {
			await save.mutateAsync({ instructions: profile.instructions, context: nextItems });
			setEditing(null);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const toInputs = (list: readonly CrewContextItem[]): CrewContextItemInput[] =>
		list.map((i) => ({ id: i.id, kind: i.kind, title: i.title, target: i.target, note: i.note }));

	const moveItem = (from: number, to: number) => {
		if (to < 0 || to >= profile.context.length || from === to) return;
		const next = toInputs(profile.context);
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		void persistItems(next);
	};

	const removeItem = (idx: number) => {
		const next = toInputs(profile.context);
		next.splice(idx, 1);
		void persistItems(next);
	};

	return (
		<div data-testid="crew-manage-context">
			<div className="mb-2.5 mt-[18px] flex items-center gap-2">
				<span className="flex-1 text-[12.5px] font-[450] text-muted-foreground">
					{t("crew.manage.contextHint", "Pinned for every job. Members are told about these at start and read what's relevant.")}
				</span>
				<button
					type="button"
					onClick={() => setEditing({ index: null, kind: "file", item: { kind: "file", title: "", target: "", note: "" } })}
					className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
				>
					<ShellIcons.FilePlus size={13} />
					<span>{t("crew.manage.addFile", "Add file")}</span>
				</button>
				<button
					type="button"
					onClick={() => setEditing({ index: null, kind: "link", item: { kind: "link", title: "", target: "", note: "" } })}
					className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
				>
					<ShellIcons.Link size={13} />
					<span>{t("crew.manage.addLink", "Add link")}</span>
				</button>
			</div>

			{error ? (
				<p role="alert" className="mb-3 rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
					{error}
				</p>
			) : null}

			{editing ? (
				<ContextItemForm
					kind={editing.kind}
					initial={editing.item}
					saving={save.isPending}
					onCancel={() => setEditing(null)}
					onSave={(item) => {
						const next = toInputs(profile.context);
						if (editing.index === null) next.push(item);
						else next[editing.index] = item;
						void persistItems(next);
					}}
				/>
			) : null}

			{profile.context.length === 0 ? (
				<p className="shell-card rounded-[10px] px-4 py-6 text-center text-[13px] text-[var(--shell-faint)]">
					{t("crew.manage.contextEmpty", "No pinned files or links yet.")}
				</p>
			) : (
				<div className="shell-card overflow-hidden rounded-[10px]">
					{profile.context.map((item, idx) => (
						<div
							key={item.id}
							draggable
							onDragStart={() => setDragIndex(idx)}
							onDragOver={(e) => e.preventDefault()}
							onDrop={() => {
								if (dragIndex !== null) moveItem(dragIndex, idx);
								setDragIndex(null);
							}}
							data-crew-context-item={item.id}
							className={cn(
								"flex min-h-[56px] items-center gap-3 px-[14px] py-[9px]",
								idx > 0 && "border-t border-border",
							)}
						>
							<span className="cursor-grab text-[var(--shell-faint)]" aria-hidden="true">
								<ShellIcons.GripVertical size={14} />
							</span>
							<span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-[var(--shell-surface-raised,var(--accent))] text-muted-foreground">
								{contextIcon(item)}
							</span>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13.5px] font-medium text-foreground">{item.title}</div>
								<div className="mt-1 truncate text-[12px] font-[450] text-muted-foreground">
									<span className="font-mono text-[11.5px] text-[var(--shell-faint)]">{item.target}</span>
									{item.note ? ` · ${item.note}` : ""}
								</div>
							</div>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<button
										type="button"
										aria-label={t("crew.manage.contextActions", { title: item.title, defaultValue: "Actions for {{title}}" })}
										className="grid size-6 shrink-0 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
									>
										<ShellIcons.Ellipsis size={14} />
									</button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end">
									<DropdownMenuItem
										onSelect={() => setEditing({ index: idx, kind: item.kind, item: { id: item.id, kind: item.kind, title: item.title, target: item.target, note: item.note } })}
									>
										{t("crew.settings.edit", "Edit")}
									</DropdownMenuItem>
									<DropdownMenuItem disabled={idx === 0} onSelect={() => moveItem(idx, idx - 1)}>
										{t("crew.manage.moveUp", "Move up")}
									</DropdownMenuItem>
									<DropdownMenuItem disabled={idx === profile.context.length - 1} onSelect={() => moveItem(idx, idx + 1)}>
										{t("crew.manage.moveDown", "Move down")}
									</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={() => removeItem(idx)} className="text-destructive focus:text-destructive">
										{t("common.remove", "Remove")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

function ContextItemForm({
	kind,
	initial,
	saving,
	onCancel,
	onSave,
}: {
	kind: "file" | "link";
	initial: CrewContextItemInput;
	saving: boolean;
	onCancel: () => void;
	onSave: (item: CrewContextItemInput) => void;
}) {
	const { t } = useTranslation();
	const [title, setTitle] = useState(initial.title);
	const [target, setTarget] = useState(initial.target);
	const [note, setNote] = useState(initial.note ?? "");

	const submit = (event: FormEvent) => {
		event.preventDefault();
		onSave({
			...(initial.id ? { id: initial.id } : {}),
			kind,
			title: title.trim(),
			target: target.trim(),
			...(note.trim() ? { note: note.trim() } : {}),
		});
	};

	return (
		<form
			onSubmit={submit}
			data-testid="crew-context-form"
			className="shell-card mb-3 flex flex-col gap-3 rounded-[10px] p-4 shadow-[0_0_0_1px_var(--border)]"
		>
			<div className="grid grid-cols-2 gap-3">
				<div>
					<label htmlFor="crew-ctx-title" className="mb-1 block text-[12px] text-muted-foreground">
						{t("crew.manage.contextTitleLabel", "Title")}
					</label>
					<input
						id="crew-ctx-title"
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						required
						maxLength={80}
						placeholder={
							kind === "file"
								? t("crew.manage.contextFileTitlePlaceholder", "Architecture notes")
								: t("crew.manage.contextLinkTitlePlaceholder", "Editor designs")
						}
						className="h-8 w-full rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
					/>
				</div>
				<div>
					<label htmlFor="crew-ctx-target" className="mb-1 block text-[12px] text-muted-foreground">
						{kind === "file" ? t("crew.manage.contextPathLabel", "Repo path") : t("crew.manage.contextUrlLabel", "URL")}
					</label>
					<input
						id="crew-ctx-target"
						value={target}
						onChange={(e) => setTarget(e.target.value)}
						required
						maxLength={500}
						placeholder={
							kind === "file"
								? t("crew.manage.contextPathPlaceholder", "docs/architecture.md")
								: t("crew.manage.contextUrlPlaceholder", "https://figma.com/design/...")
						}
						className="h-8 w-full rounded-[8px] bg-background px-2.5 font-mono text-[12px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
					/>
				</div>
			</div>
			<div>
				<label htmlFor="crew-ctx-note" className="mb-1 block text-[12px] text-muted-foreground">
					{t("crew.manage.contextNoteLabel", "Note (optional)")}
				</label>
				<input
					id="crew-ctx-note"
					value={note}
					onChange={(e) => setNote(e.target.value)}
					maxLength={300}
					placeholder={t("crew.manage.contextNotePlaceholder", "Why members should read this")}
					className="h-8 w-full rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
				/>
			</div>
			<div className="flex justify-end gap-2">
				<button type="button" onClick={onCancel} className="shell-btn-secondary flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium">
					{t("common.cancel", "Cancel")}
				</button>
				<button type="submit" disabled={saving || !title.trim() || !target.trim()} className="shell-btn-accent flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-50">
					{t("common.save", "Save")}
				</button>
			</div>
		</form>
	);
}
