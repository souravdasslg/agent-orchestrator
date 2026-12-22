// Fork addition (Crew). Files tab of the Crew page: pinned files and links
// (up to 24 in order) with drag-handle reorder, hover actions, and menu actions.

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowDown,
	ArrowUp,
	Bug,
	Ellipsis,
	FileCode2,
	FilePlus,
	FileText,
	GripVertical,
	Link,
	Pencil,
	Trash2,
} from "@/components/app-icons";
import { useSaveCrewProfile } from "../../../hooks/useCrew";
import { apiErrorMessage } from "../../../lib/api-client";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import type { CrewContextItem, CrewContextItemInput, CrewProfile } from "../../../types/crew";
import { BridgePanel } from "../../fork/BridgePanel";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { ShellDropdownMenuScope } from "../../shell/menus";
import { PenTool } from "../../shell/shell-icons";
import { Button } from "../../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../ui/dropdown-menu";
import { Input } from "../../ui/input";

export const MAX_CREW_CONTEXT_ITEMS = 24;

function contextIcon(item: CrewContextItem) {
	if (item.kind === "file") {
		const isCode = /\.(ts|tsx|js|jsx|go|py|rs|json|yaml|yml|sql)$/i.test(item.target);
		return isCode ? (
			<FileCode2 className="size-icon-sm" aria-hidden="true" />
		) : (
			<FileText className="size-icon-sm" aria-hidden="true" />
		);
	}
	if (item.linkKind === "figma") return <PenTool className="size-icon-sm" aria-hidden="true" />;
	if (item.linkKind === "github") return <Bug className="size-icon-sm" aria-hidden="true" />;
	return <Link className="size-icon-sm" aria-hidden="true" />;
}

export function CrewContextTab({ projectId, profile }: { projectId: string; profile: CrewProfile }) {
	const { t } = useTranslation();
	const inShell = shellEnabled();
	const save = useSaveCrewProfile(projectId);
	const [editing, setEditing] = useState<{
		index: number | null;
		kind: "file" | "link";
		item: CrewContextItemInput;
	} | null>(null);
	const [dragIndex, setDragIndex] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);

	const atLimit = profile.context.length >= MAX_CREW_CONTEXT_ITEMS;

	const persistItems = async (nextItems: CrewContextItemInput[]) => {
		if (save.isPending) return;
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
		if (save.isPending || to < 0 || to >= profile.context.length || from === to) return;
		const next = toInputs(profile.context);
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		void persistItems(next);
	};

	const removeItem = (idx: number) => {
		if (save.isPending) return;
		const next = toInputs(profile.context);
		next.splice(idx, 1);
		void persistItems(next);
	};

	const startEdit = (idx: number, item: CrewContextItem) => {
		setEditing({
			index: idx,
			kind: item.kind,
			item: { id: item.id, kind: item.kind, title: item.title, target: item.target, note: item.note },
		});
	};

	return (
		<div data-testid="crew-manage-context">
			<div className="bhq-crew-tb">
				<span className="bhq-crew-hint">
					{inShell ? t("crew.manage.filesHint") : t("crew.manage.contextHint")}
				</span>
				<span className="bhq-crew-limit" data-testid="crew-files-count">
					{t("crew.manage.filesCountLimit", { count: profile.context.length, max: MAX_CREW_CONTEXT_ITEMS })}
				</span>
				<Button
					type="button"
					variant="primary"
					size="sm"
					disabled={atLimit}
					onClick={() =>
						setEditing({ index: null, kind: "file", item: { kind: "file", title: "", target: "", note: "" } })
					}
				>
					<FilePlus className="size-icon-sm" aria-hidden="true" />
					<span>{t("crew.manage.addFile")}</span>
				</Button>
				<Button
					type="button"
					variant="secondary"
					size="sm"
					disabled={atLimit}
					onClick={() =>
						setEditing({ index: null, kind: "link", item: { kind: "link", title: "", target: "", note: "" } })
					}
				>
					<Link className="size-icon-sm" aria-hidden="true" />
					<span>{t("crew.manage.addLink")}</span>
				</Button>
			</div>

			{error ? (
				<p role="alert" className="mb-3 text-xs text-destructive">
					{error}
				</p>
			) : null}

			{editing ? (
				<ContextItemForm
					key={`${editing.kind}:${editing.index ?? "new"}:${editing.item.id ?? ""}`}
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
				<BridgePanel faceClassName="bhq-crew-empty">
					<p>{t("crew.manage.contextEmpty")}</p>
				</BridgePanel>
			) : (
				<BridgePanel faceClassName="bhq-crew-list">
					{profile.context.map((item, idx) => {
						const menuEntries: MenuEntry[] = [
							{
								kind: "item",
								id: "file-edit",
								label: t("crew.settings.edit"),
								icon: <Pencil className="size-icon-sm" aria-hidden="true" />,
								onSelect: () => startEdit(idx, item),
							},
							{
								kind: "item",
								id: "file-move-up",
								label: t("crew.manage.moveUp"),
								icon: <ArrowUp className="size-icon-sm" aria-hidden="true" />,
								disabled: idx === 0,
								onSelect: () => moveItem(idx, idx - 1),
							},
							{
								kind: "item",
								id: "file-move-down",
								label: t("crew.manage.moveDown"),
								icon: <ArrowDown className="size-icon-sm" aria-hidden="true" />,
								disabled: idx === profile.context.length - 1,
								onSelect: () => moveItem(idx, idx + 1),
							},
							{ kind: "separator", id: "file-remove-sep" },
							{
								kind: "item",
								id: "file-remove",
								label: t("common.remove"),
								icon: <Trash2 className="size-icon-sm" aria-hidden="true" />,
								destructive: true,
								onSelect: () => removeItem(idx),
							},
						];

						return (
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
								className="bhq-crew-cx"
							>
								<span className="bhq-crew-grip" aria-hidden="true">
									<GripVertical className="size-icon-sm" />
								</span>
								<span className="bhq-crew-ki">{contextIcon(item)}</span>
								<div className="bhq-crew-tx">
									<div className="bhq-crew-nm">{item.title}</div>
									<div className="bhq-crew-sub">
										<span className="bhq-crew-target">{item.target}</span>
										{item.note ? ` · ${item.note}` : ""}
									</div>
								</div>
								<div className="bhq-crew-cx-act">
									<div className="bhq-crew-row-quick">
										<Button
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => startEdit(idx, item)}
										>
											{t("crew.settings.edit")}
										</Button>
										<Button
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => removeItem(idx)}
										>
											{t("common.remove")}
										</Button>
									</div>
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<Button
												type="button"
												variant="quiet"
												size="icon-xs"
												aria-label={t("crew.manage.contextActions", { title: item.title })}
											>
												<Ellipsis className="size-icon-sm" aria-hidden="true" />
											</Button>
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end">
											<ShellDropdownMenuScope>
												<MenuEntries entries={menuEntries} />
											</ShellDropdownMenuScope>
										</DropdownMenuContent>
									</DropdownMenu>
								</div>
							</div>
						);
					})}
				</BridgePanel>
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
		<BridgePanel className="bhq-crew-inline-form" faceClassName="bhq-crew-inline-form-face">
			<form onSubmit={submit} data-testid="crew-context-form" className="flex flex-col gap-3">
				<div className="grid grid-cols-2 gap-3">
					<div>
						<label htmlFor="crew-ctx-title" className="mb-1 block text-xs text-muted-foreground">
							{t("crew.manage.contextTitleLabel")}
						</label>
						<Input
							id="crew-ctx-title"
							value={title}
							onChange={(e) => setTitle(e.target.value)}
							required
							maxLength={80}
							placeholder={
								kind === "file"
									? t("crew.manage.contextFileTitlePlaceholder")
									: t("crew.manage.contextLinkTitlePlaceholder")
							}
						/>
					</div>
					<div>
						<label htmlFor="crew-ctx-target" className="mb-1 block text-xs text-muted-foreground">
							{kind === "file" ? t("crew.manage.contextPathLabel") : t("crew.manage.contextUrlLabel")}
						</label>
						<Input
							id="crew-ctx-target"
							value={target}
							onChange={(e) => setTarget(e.target.value)}
							required
							maxLength={500}
							placeholder={
								kind === "file"
									? t("crew.manage.contextPathPlaceholder")
									: t("crew.manage.contextUrlPlaceholder")
							}
							className="font-mono text-xs"
						/>
					</div>
				</div>
				<div>
					<label htmlFor="crew-ctx-note" className="mb-1 block text-xs text-muted-foreground">
						{t("crew.manage.contextNoteLabel")}
					</label>
					<Input
						id="crew-ctx-note"
						value={note}
						onChange={(e) => setNote(e.target.value)}
						maxLength={300}
						placeholder={t("crew.manage.contextNotePlaceholder")}
					/>
				</div>
				<div className="flex justify-end gap-2">
					<Button type="button" variant="secondary" size="sm" onClick={onCancel}>
						{t("common.cancel")}
					</Button>
					<Button type="submit" variant="primary" size="sm" disabled={saving || !title.trim() || !target.trim()}>
						{t("common.save")}
					</Button>
				</div>
			</form>
		</BridgePanel>
	);
}
