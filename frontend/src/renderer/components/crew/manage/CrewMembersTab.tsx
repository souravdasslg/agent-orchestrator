// Fork addition (Crew). Members tab of the Crew page: shared member list,
// right-side edit drawer, and .claude/agents import modal.

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewAgentFiles, useImportCrewMember, useSaveCrewMembers } from "../../../hooks/useCrew";
import { apiErrorMessage } from "../../../lib/api-client";
import { BOT_CHARACTERS, botLookToken, nextBotColor, parseBotLook } from "../../../lib/bot-palette";
import { cn } from "../../../lib/utils";
import type { CrewAccess, CrewMember } from "../../../types/crew";
import { ShellIcons } from "../../shell/shell-icons";
import { CrewFace } from "../CrewFace";

const LOOK_PRESETS = [
	"violet.conductor",
	"pink.arranger",
	"orange.drummer",
	"teal.listener",
	"green.tuner",
	"gold.pianist",
] as const;

function makeNewMember(crew: readonly CrewMember[], fallbackName: string): CrewMember {
	const color = nextBotColor(crew.map((m) => parseBotLook(m.look).color));
	const character = BOT_CHARACTERS[crew.length % BOT_CHARACTERS.length];
	return {
		id: "",
		role: "member",
		name: fallbackName,
		look: botLookToken(color, character),
		description: "",
		instructions: "",
		callWhen: [],
		access: "writes",
	};
}

export function CrewMembersTab({ projectId, members }: { projectId: string; members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	const save = useSaveCrewMembers(projectId);
	const importMember = useImportCrewMember(projectId);
	const [editing, setEditing] = useState<CrewMember | null>(null);
	const [importOpen, setImportOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const persist = async (next: CrewMember[]) => {
		setError(null);
		try {
			await save.mutateAsync(next);
			setEditing(null);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const removeMember = (memberId: string) => {
		void persist(members.filter((m) => m.id !== memberId));
	};

	return (
		<div data-testid="crew-manage-members">
			<div className="mb-2.5 mt-[18px] flex items-center gap-2">
				<span className="flex-1 text-[12.5px] font-[450] text-muted-foreground">
					{t("crew.manage.membersHint", "Each member's instructions apply on this project only.")}
				</span>
				<button
					type="button"
					onClick={() => setImportOpen(true)}
					className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
				>
					<ShellIcons.Download size={13} />
					<span>{t("crew.settings.import", "Import")}</span>
				</button>
				<button
					type="button"
					onClick={() => setEditing(makeNewMember(members, t("crew.settings.newName", "New member")))}
					className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
				>
					<ShellIcons.Plus size={13} />
					<span>{t("crew.settings.add", "Add member")}</span>
				</button>
			</div>

			{error ? (
				<p role="alert" className="mb-3 rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
					{error}
				</p>
			) : null}

			<div className="shell-card overflow-hidden rounded-[10px]">
				{members.map((member, idx) => {
					const calledFor =
						member.role === "captain"
							? t("crew.settings.everyJob", "Every job")
							: member.callWhen.length > 0
								? member.callWhen.join(", ")
								: t("crew.settings.whenAsked", "When asked");
					return (
						<div
							key={member.id}
							data-crew-member={member.id}
							className={cn(
								"group/member flex min-h-[56px] items-center gap-3 px-[14px] py-[9px] hover:bg-[var(--color-interactive-hover)]",
								idx > 0 && "border-t border-border",
							)}
						>
							<CrewFace member={member} size="md" />
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13.5px] font-medium text-foreground">{member.name}</div>
								<div className="mt-1 truncate text-[12px] font-[450] text-muted-foreground">
									<span>{member.description || ""}</span>
									<span className="text-[var(--shell-faint)]">
										{member.description ? " · " : ""}
										{`${t("crew.settings.calledFor", "Called for")} ${calledFor}`}
									</span>
								</div>
							</div>
							<span className="w-[52px] shrink-0 text-right text-[12px] text-muted-foreground group-hover/member:hidden group-focus-within/member:hidden">
								{member.access === "writes"
									? t("crew.manage.writes", "Writes")
									: t("crew.manage.reads", "Reads")}
							</span>
							<div className="hidden shrink-0 items-center gap-1 group-hover/member:flex group-focus-within/member:flex">
								<button
									type="button"
									onClick={() => setEditing(member)}
									className="inline-flex h-[28px] items-center rounded-[7px] px-[11px] text-[12.5px] font-medium text-[var(--shell-row-text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-accent"
								>
									{t("crew.settings.edit", "Edit")}
								</button>
								{member.role !== "captain" ? (
									<button
										type="button"
										aria-label={t("crew.manage.removeMember", { name: member.name, defaultValue: "Remove {{name}}" })}
										onClick={() => removeMember(member.id)}
										className="grid size-7 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-destructive"
									>
										<ShellIcons.Trash2 size={14} />
									</button>
								) : null}
							</div>
						</div>
					);
				})}
			</div>

			{editing ? (
				<CrewMemberDrawer
					member={editing}
					saving={save.isPending}
					onCancel={() => setEditing(null)}
					onSave={(updated) => {
						const isNew = editing.id === "";
						const next = isNew
							? [...members, updated]
							: members.map((m) => (m.id === updated.id ? updated : m));
						void persist(next);
					}}
				/>
			) : null}

			{importOpen ? (
				<CrewImportModal
					projectId={projectId}
					members={members}
					importing={importMember.isPending}
					onClose={() => setImportOpen(false)}
					onImport={async (paths) => {
						setError(null);
						try {
							const usedColors = members.map((m) => parseBotLook(m.look).color);
							for (let i = 0; i < paths.length; i++) {
								const color = nextBotColor(usedColors);
								usedColors.push(color);
								const look = botLookToken(color, BOT_CHARACTERS[(members.length + i) % BOT_CHARACTERS.length]);
								await importMember.mutateAsync({ path: paths[i], look });
							}
							setImportOpen(false);
						} catch (err) {
							setError(apiErrorMessage(err));
						}
					}}
				/>
			) : null}
		</div>
	);
}

function CrewMemberDrawer({
	member,
	saving,
	onCancel,
	onSave,
}: {
	member: CrewMember;
	saving: boolean;
	onCancel: () => void;
	onSave: (member: CrewMember) => void;
}) {
	const { t } = useTranslation();
	const [look, setLook] = useState(member.look);
	const [name, setName] = useState(member.name);
	const [description, setDescription] = useState(member.description);
	const [hintsText, setHintsText] = useState(member.callWhen.join(", "));
	const [access, setAccess] = useState<CrewAccess>(member.access);
	const [instructions, setInstructions] = useState(member.instructions);

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const callWhen = hintsText
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		onSave({
			...member,
			look,
			name: name.trim(),
			description: description.trim(),
			callWhen: member.role === "captain" ? [] : callWhen,
			access: member.role === "captain" ? "reads" : access,
			instructions: instructions.trim(),
		});
	};

	return (
		<div className="fixed inset-0 z-modal flex justify-end bg-black/35" data-testid="crew-member-drawer">
			<form
				onSubmit={submit}
				className="flex h-full w-[420px] max-w-full flex-col overflow-y-auto border-l border-border bg-[var(--shell-surface-raised,var(--popover))] px-5 py-[18px] shadow-2xl"
			>
				<div className="flex items-center gap-2.5">
					<CrewFace member={{ ...member, look }} size="md" />
					<h2 className="flex-1 truncate text-[15.5px] font-semibold text-foreground">
						{name.trim() || t("crew.settings.newName", "New member")}
					</h2>
					<button
						type="button"
						aria-label={t("common.close", "Close")}
						onClick={onCancel}
						className="grid size-7 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						<ShellIcons.X size={16} />
					</button>
				</div>

				<div className="mt-4">
					<label className="mb-1.5 block text-[12px] text-muted-foreground">{t("crew.manage.look", "Look")}</label>
					<div className="flex gap-2">
						{LOOK_PRESETS.map((preset) => (
							<button
								key={preset}
								type="button"
								aria-label={preset}
								aria-pressed={look === preset}
								onClick={() => setLook(preset)}
								className={cn(
									"grid size-[34px] place-items-center rounded-[9px]",
									look === preset && "ring-2 ring-foreground",
								)}
							>
								<CrewFace member={{ ...member, look: preset }} size="md" />
							</button>
						))}
					</div>
				</div>

				<div className="mt-4">
					<label htmlFor="crew-drawer-name" className="mb-1.5 block text-[12px] text-muted-foreground">
						{t("crew.manage.name", "Name")}
					</label>
					<input
						id="crew-drawer-name"
						value={name}
						onChange={(e) => setName(e.target.value)}
						maxLength={40}
						required
						className="h-8 w-full rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:ring-1 focus:ring-foreground"
					/>
				</div>

				<div className="mt-4">
					<label htmlFor="crew-drawer-desc" className="mb-1.5 block text-[12px] text-muted-foreground">
						{t("crew.manage.whatIDo", "What I do")}
					</label>
					<input
						id="crew-drawer-desc"
						value={description}
						onChange={(e) => setDescription(e.target.value)}
						maxLength={200}
						className="h-8 w-full rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:ring-1 focus:ring-foreground"
					/>
				</div>

				{member.role !== "captain" ? (
					<>
						<div className="mt-4">
							<label htmlFor="crew-drawer-hints" className="mb-1.5 block text-[12px] text-muted-foreground">
								{t("crew.settings.calledFor", "Called for")}
							</label>
							<input
								id="crew-drawer-hints"
								value={hintsText}
								onChange={(e) => setHintsText(e.target.value)}
								placeholder={t("crew.settings.callWhenPlaceholder", "figma.com, design, screen")}
								className="h-8 w-full rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:ring-1 focus:ring-foreground"
							/>
						</div>

						<div className="mt-4">
							<span className="mb-1.5 block text-[12px] text-muted-foreground">{t("crew.manage.access", "Access")}</span>
							<div className="inline-flex rounded-[8px] bg-background p-0.5 shadow-[inset_0_0_0_1px_var(--border)]">
								<button
									type="button"
									onClick={() => setAccess("writes")}
									className={cn(
										"inline-flex h-6 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px]",
										access === "writes" ? "bg-accent text-foreground" : "text-muted-foreground",
									)}
								>
									<ShellIcons.Pencil size={12} />
									<span>{t("crew.manage.writes", "Writes")}</span>
								</button>
								<button
									type="button"
									onClick={() => setAccess("reads")}
									className={cn(
										"inline-flex h-6 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px]",
										access === "reads" ? "bg-accent text-foreground" : "text-muted-foreground",
									)}
								>
									<ShellIcons.Eye size={12} />
									<span>{t("crew.manage.reads", "Reads")}</span>
								</button>
							</div>
						</div>
					</>
				) : null}

				<div className="mt-4 flex-1">
					<label htmlFor="crew-drawer-instructions" className="mb-1.5 block text-[12px] text-muted-foreground">
						{t("crew.manage.memberInstructions", "Instructions on this project")}
					</label>
					<textarea
						id="crew-drawer-instructions"
						value={instructions}
						onChange={(e) => setInstructions(e.target.value)}
						rows={7}
						maxLength={20000}
						className="shell-card min-h-[150px] w-full resize-y rounded-[10px] p-3 text-[12.5px] leading-relaxed text-[var(--shell-row-text)] shadow-[0_0_0_1px_var(--border)] outline-none focus:ring-1 focus:ring-foreground"
					/>
				</div>

				<div className="mt-5 flex justify-end gap-2">
					<button
						type="button"
						onClick={onCancel}
						className="shell-btn-secondary flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium"
					>
						{t("common.cancel", "Cancel")}
					</button>
					<button
						type="submit"
						disabled={saving || !name.trim()}
						className="shell-btn-accent flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-50"
					>
						{t("common.save", "Save")}
					</button>
				</div>
			</form>
		</div>
	);
}

function CrewImportModal({
	projectId,
	members,
	importing,
	onClose,
	onImport,
}: {
	projectId: string;
	members: readonly CrewMember[];
	importing: boolean;
	onClose: () => void;
	onImport: (paths: string[]) => Promise<void>;
}) {
	const { t } = useTranslation();
	const filesQuery = useCrewAgentFiles(projectId, true);
	const files = filesQuery.data ?? [];
	const alreadyImported = new Set(members.map((m) => m.importedFrom).filter(Boolean));
	const [selected, setSelected] = useState<Set<string>>(new Set());

	const toggle = (path: string) => {
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
	};

	return (
		<div className="fixed inset-0 z-modal flex items-center justify-center bg-black/55" data-testid="crew-import-modal">
			<div className="w-[520px] max-w-[92vw] rounded-[14px] bg-[var(--shell-surface-raised,var(--popover))] p-5 shadow-2xl ring-1 ring-border">
				<h2 className="text-[15.5px] font-semibold text-foreground">
					{t("crew.manage.importTitle", "Import from .claude/agents")}
				</h2>
				<p className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">
					{t("crew.manage.importLead", "Agent files found in this repo. Each becomes a crew member with its own instructions.")}
				</p>

				<div className="mt-3 flex max-h-64 flex-col gap-1.5 overflow-y-auto">
					{files.length === 0 ? (
						<p className="py-4 text-[12.5px] text-[var(--shell-faint)]">
							{t("crew.settings.importNone", "No agent files found in .claude/agents.")}
						</p>
					) : (
						files.map((file) => {
							const checked = selected.has(file.path);
							const disabled = alreadyImported.has(file.path);
							return (
								<label
									key={file.path}
									className={cn(
										"flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1.5 hover:bg-[var(--color-interactive-hover)]",
										disabled && "cursor-not-allowed opacity-50",
									)}
								>
									<input
										type="checkbox"
										checked={checked}
										disabled={disabled}
										onChange={() => toggle(file.path)}
										className="size-4 accent-[var(--shell-action-accent)]"
									/>
									<span className="min-w-0 flex-1">
										<span className="block truncate text-[13px] text-[var(--shell-row-text)]">{file.name}</span>
										{file.description ? (
											<span className="block truncate text-[12px] text-[var(--shell-faint)]">{file.description}</span>
										) : null}
									</span>
								</label>
							);
						})
					)}
				</div>

				<div className="mt-5 flex justify-end gap-2">
					<button
						type="button"
						onClick={onClose}
						className="shell-btn-secondary flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium"
					>
						{t("common.cancel", "Cancel")}
					</button>
					<button
						type="button"
						disabled={importing || selected.size === 0}
						onClick={() => void onImport([...selected])}
						className="shell-btn-accent flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-50"
					>
						{t("crew.manage.importCount", { count: selected.size, defaultValue: "Import {{count}}" })}
					</button>
				</div>
			</div>
		</div>
	);
}
