// Fork addition (Crew). Members tab of the Crew page: Bridge roster table,
// member edit dialog, remove confirmation, and agent import modal.

import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Ellipsis, Eye, Pencil, Plus, Trash2 } from "@/components/app-icons";
import { agentModelsQueryOptions } from "../../../hooks/useAgentModelsQuery";
import { useCrewAgentFiles, useImportCrewMember, useSaveCrewMembers } from "../../../hooks/useCrew";
import { agentModelDisplayLabel } from "../../../lib/agent-model-choices";
import { AGENT_OPTIONS, agentLabel } from "../../../lib/agent-options";
import { apiErrorMessage } from "../../../lib/api-client";
import { BOT_CHARACTERS, botLookToken, nextBotColor, parseBotLook } from "../../../lib/bot-palette";
import { formatCrewMemberConfig } from "../../../lib/crew/crew-model-label";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import { cn } from "../../../lib/utils";
import type { CrewAccess, CrewMember } from "../../../types/crew";
import { ConfirmDialog } from "../../ConfirmDialog";
import { BridgePanel } from "../../fork/BridgePanel";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { formatEffortLabel } from "../../settings/EffortPicker";
import { ShellDropdownMenuScope } from "../../shell/menus";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
	settingsDialogBodyClass,
	settingsDialogContentClass,
	settingsDialogFooterClass,
	settingsDialogHeaderClass,
} from "../../ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../ui/dropdown-menu";
import { Input } from "../../ui/input";
import { Pressable } from "../../ui/pressable";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { CrewFace } from "../CrewFace";

const PROJECT_DEFAULT_VALUE = "__project_default__";
const FALLBACK_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const LOOK_PRESETS = [
	"violet.conductor",
	"pink.arranger",
	"orange.drummer",
	"teal.listener",
	"green.tuner",
	"gold.pianist",
] as const;

const LEGACY_CAPTAIN_DESCRIPTION = "Plans every job and asks for your yes";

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
	const inShell = shellEnabled();
	const save = useSaveCrewMembers(projectId);
	const importMember = useImportCrewMember(projectId);
	const [editing, setEditing] = useState<CrewMember | null>(null);
	const [removing, setRemoving] = useState<CrewMember | null>(null);
	const [importOpen, setImportOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const persist = async (next: CrewMember[]) => {
		setError(null);
		try {
			await save.mutateAsync(next);
			setEditing(null);
			setRemoving(null);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const describeMember = (member: CrewMember): string => {
		if (inShell && member.role === "captain" && member.description.trim() === LEGACY_CAPTAIN_DESCRIPTION) {
			return t("crew.start.captainDescription");
		}
		return member.description;
	};

	return (
		<div data-testid="crew-manage-members">
			<div className="bhq-crew-tb">
				<span className="bhq-crew-hint">{t("crew.manage.membersHint")}</span>
				<Button type="button" variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
					<Download className="size-icon-sm" aria-hidden="true" />
					<span>{inShell ? t("crew.manage.importAgents") : t("crew.settings.import")}</span>
				</Button>
				<Button
					type="button"
					variant="primary"
					size="sm"
					onClick={() => setEditing(makeNewMember(members, t("crew.settings.newName")))}
				>
					<Plus className="size-icon-sm" aria-hidden="true" />
					<span>{t("crew.settings.add")}</span>
				</Button>
			</div>

			{error ? (
				<p role="alert" className="mb-3 text-xs text-destructive">
					{error}
				</p>
			) : null}

			<BridgePanel>
				{inShell ? (
					<div className="bhq-crew-colh" aria-hidden="true">
						<span className="bhq-crew-colh-desc">{t("crew.manage.whatIDo")}</span>
						<span className="bhq-crew-colh-call">{t("crew.manage.calledInBy")}</span>
						<span className="bhq-crew-colh-access">{t("crew.manage.access")}</span>
						<span className="bhq-crew-colh-act" />
					</div>
				) : null}
				<div className="bhq-crew-list">
					{members.map((member) => {
						const description = describeMember(member);
						const triggers =
							member.role === "captain"
								? [inShell ? t("crew.manage.everySession") : t("crew.settings.everyJob")]
								: member.callWhen.length > 0
									? member.callWhen
									: [t("crew.settings.whenAsked")];
						const accessLabel =
							member.access === "writes" ? t("crew.manage.writes") : t("crew.manage.reads");
						const menuEntries: MenuEntry[] = [
							{
								kind: "item",
								id: "member-edit",
								label: t("crew.settings.edit"),
								icon: <Pencil className="size-icon-sm" aria-hidden="true" />,
								onSelect: () => setEditing(member),
							},
							...(member.role !== "captain"
								? [
										{ kind: "separator" as const, id: "member-remove-sep" },
										{
											kind: "item" as const,
											id: "member-remove",
											label: t("common.remove"),
											icon: <Trash2 className="size-icon-sm" aria-hidden="true" />,
											destructive: true,
											onSelect: () => setRemoving(member),
										},
									]
								: []),
						];

						return (
							<div key={member.id} data-crew-member={member.id} className="bhq-crew-mm">
								<CrewFace member={member} size="md" />
								<div className="bhq-crew-tx">
									<div className="bhq-crew-nm">{member.name}</div>
									<div className="bhq-crew-sub">
										<span>{description}</span>
										{!inShell ? (
											<span className="text-passive">
												{description ? " · " : ""}
												{`${t("crew.settings.calledFor")} ${triggers.join(", ")}`}
											</span>
										) : null}
									</div>
									<div
										className="truncate text-caption text-passive"
										data-testid={`crew-member-config-${member.id}`}
									>
										{formatCrewMemberConfig(member, t)}
									</div>
								</div>

								{inShell ? (
									<div className="bhq-crew-cf">
										{triggers.map((trigger) => (
											<span key={trigger} className="bhq-crew-chip">
												{trigger}
											</span>
										))}
									</div>
								) : null}

								<div className="bhq-crew-ac">
									<span
										className="bhq-crew-chip"
										data-tone={member.access === "writes" ? "accent" : "muted"}
									>
										{accessLabel}
									</span>
								</div>

								<div className="bhq-crew-act">
									<div className="bhq-crew-row-quick">
										<Button
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => setEditing(member)}
										>
											{t("crew.settings.edit")}
										</Button>
										{member.role !== "captain" ? (
											<Button
												type="button"
												variant="destructive-ghost"
												size="icon-xs"
												aria-label={t("crew.manage.removeMember", { name: member.name })}
												onClick={() => setRemoving(member)}
											>
												<Trash2 className="size-icon-sm" aria-hidden="true" />
											</Button>
										) : null}
									</div>
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<Button
												type="button"
												variant="quiet"
												size="icon-xs"
												aria-label={t("crew.manage.memberActions", { name: member.name })}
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
				</div>
			</BridgePanel>

			<CrewMemberDialog
				projectId={projectId}
				member={editing}
				saving={save.isPending}
				error={error}
				onCancel={() => {
					setError(null);
					setEditing(null);
				}}
				onSave={(updated) => {
					if (!editing) return;
					const isNew = editing.id === "";
					const next = isNew
						? [...members, updated]
						: members.map((m) => (m.id === updated.id ? updated : m));
					void persist(next);
				}}
			/>

			<CrewImportModal
				open={importOpen}
				projectId={projectId}
				members={members}
				importing={importMember.isPending}
				error={error}
				onOpenChange={(next) => {
					if (!next) setError(null);
					setImportOpen(next);
				}}
				onImport={async (paths) => {
					setError(null);
					try {
						const usedColors = members.map((m) => parseBotLook(m.look).color);
						for (let i = 0; i < paths.length; i++) {
							const color = nextBotColor(usedColors);
							usedColors.push(color);
							const look = botLookToken(
								color,
								BOT_CHARACTERS[(members.length + i) % BOT_CHARACTERS.length],
							);
							await importMember.mutateAsync({ path: paths[i], look });
						}
						setImportOpen(false);
					} catch (err) {
						setError(apiErrorMessage(err));
					}
				}}
			/>

			<ConfirmDialog
				open={removing !== null}
				onOpenChange={(open) => {
					if (!open) setRemoving(null);
				}}
				title={removing ? t("crew.manage.removeMemberConfirmTitle", { name: removing.name }) : ""}
				description={removing ? t("crew.manage.removeMemberConfirmBody", { name: removing.name }) : ""}
				confirmLabel={t("common.remove")}
				destructive
				busy={save.isPending}
				onConfirm={() => {
					if (!removing) return;
					setRemoving(null);
					void persist(members.filter((m) => m.id !== removing.id));
				}}
			/>
		</div>
	);
}

function CrewMemberDialog({
	projectId,
	member,
	saving,
	error,
	onCancel,
	onSave,
}: {
	projectId: string;
	member: CrewMember | null;
	saving: boolean;
	error?: string | null;
	onCancel: () => void;
	onSave: (member: CrewMember) => void;
}) {
	const { t } = useTranslation();
	const inShell = shellEnabled();
	const [look, setLook] = useState(member?.look ?? LOOK_PRESETS[0]);
	const [name, setName] = useState(member?.name ?? "");
	const [description, setDescription] = useState(member?.description ?? "");
	const [hintsText, setHintsText] = useState(member ? member.callWhen.join(", ") : "");
	const [access, setAccess] = useState<CrewAccess>(member?.access ?? "writes");
	const [harness, setHarness] = useState<string>(member?.harness ?? "");
	const [model, setModel] = useState<string>(member?.model ?? "");
	const [effort, setEffort] = useState<string>(member?.effort ?? "");
	const [instructions, setInstructions] = useState(member?.instructions ?? "");

	useEffect(() => {
		if (!member) return;
		setLook(member.look);
		setName(member.name);
		setDescription(member.description);
		setHintsText(member.callWhen.join(", "));
		setAccess(member.access);
		setHarness(member.harness ?? "");
		setModel(member.model ?? "");
		setEffort(member.effort ?? "");
		setInstructions(member.instructions);
	}, [member]);

	const modelsQuery = useQuery({
		...agentModelsQueryOptions(harness, projectId, undefined, true),
		enabled: member !== null && Boolean(harness),
	});
	const catalogModels = modelsQuery.data?.models ?? [];
	const catalogModel = (id: string) => catalogModels.find((item) => (id ? item.id === id : item.isDefault));
	// The daemon leaves out the efforts of a model that takes none; a model it does not list may take any.
	const effortsOf = (id: string): readonly string[] => {
		const listed = catalogModel(id);
		return listed ? (listed.efforts ?? []) : FALLBACK_EFFORTS;
	};
	const effortChoices = effortsOf(model);

	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (!member) return;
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
			harness: harness.trim() || undefined,
			model: model.trim() || undefined,
			effort: effort.trim() || undefined,
			instructions: instructions.trim(),
		});
	};

	return (
		<Dialog open={member !== null} onOpenChange={(next) => { if (!next && !saving) onCancel(); }}>
			<DialogContent
				showCloseButton={false}
				data-testid="crew-member-drawer"
				className={cn(settingsDialogContentClass, "w-[min(480px,calc(100vw-32px))]")}
			>
				{member ? (
					<form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
						<div data-slot="dialog-header" className={settingsDialogHeaderClass}>
							<div className="flex items-center gap-2.5">
								<CrewFace member={{ ...member, look }} size="md" />
								<div className="min-w-0 flex-1">
									<DialogTitle className="truncate text-subtitle font-semibold text-foreground">
										{name.trim() || t("crew.settings.newName")}
									</DialogTitle>
									<DialogDescription className="text-xs text-muted-foreground">
										{t("crew.manage.memberDialogDescription")}
									</DialogDescription>
								</div>
							</div>
						</div>

						<div data-slot="dialog-body" className={settingsDialogBodyClass}>
							{error ? (
								<p role="alert" className="text-xs text-destructive">
									{error}
								</p>
							) : null}
							<div>
								<span className="mb-1.5 block text-xs text-muted-foreground">{t("crew.manage.look")}</span>
								<div className="flex gap-2">
									{LOOK_PRESETS.map((preset) => (
										<Pressable
											key={preset}
											aria-label={preset}
											aria-pressed={look === preset}
											onClick={() => setLook(preset)}
											className="bhq-crew-look-tile"
										>
											<CrewFace member={{ ...member, look: preset }} size="md" />
										</Pressable>
									))}
								</div>
							</div>

							<div>
								<label htmlFor="crew-drawer-name" className="mb-1.5 block text-xs text-muted-foreground">
									{t("crew.manage.name")}
								</label>
								<Input
									id="crew-drawer-name"
									value={name}
									onChange={(e) => setName(e.target.value)}
									maxLength={40}
									required
								/>
							</div>

							<div>
								<label htmlFor="crew-drawer-desc" className="mb-1.5 block text-xs text-muted-foreground">
									{t("crew.manage.whatIDo")}
								</label>
								<Input
									id="crew-drawer-desc"
									value={description}
									onChange={(e) => setDescription(e.target.value)}
									maxLength={200}
								/>
							</div>

							{member.role !== "captain" ? (
								<>
									<div>
										<label htmlFor="crew-drawer-hints" className="mb-1.5 block text-xs text-muted-foreground">
											{inShell ? t("crew.manage.calledInBy") : t("crew.settings.calledFor")}
										</label>
										<Input
											id="crew-drawer-hints"
											value={hintsText}
											onChange={(e) => setHintsText(e.target.value)}
											placeholder={t("crew.settings.callWhenPlaceholder")}
										/>
									</div>

									<div>
										<span className="mb-1.5 block text-xs text-muted-foreground">
											{t("crew.manage.access")}
										</span>
										<div className="bhq-crew-segg">
											<Pressable
												aria-pressed={access === "writes"}
												onClick={() => setAccess("writes")}
												className="bhq-crew-segg-btn"
											>
												<Pencil className="size-icon-xs" aria-hidden="true" />
												<span>{t("crew.manage.writes")}</span>
											</Pressable>
											<Pressable
												aria-pressed={access === "reads"}
												onClick={() => setAccess("reads")}
												className="bhq-crew-segg-btn"
											>
												<Eye className="size-icon-xs" aria-hidden="true" />
												<span>{t("crew.manage.reads")}</span>
											</Pressable>
										</div>
									</div>
								</>
							) : null}

							<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<div className="sm:col-span-2">
									<label htmlFor="crew-drawer-agent" className="mb-1.5 block text-xs text-muted-foreground">
										{t("crew.manage.agent")}
									</label>
									<Select
										value={harness || PROJECT_DEFAULT_VALUE}
										onValueChange={(next) => {
											const value = next === PROJECT_DEFAULT_VALUE ? "" : next;
											setHarness(value);
											setModel("");
											setEffort("");
										}}
									>
										<SelectTrigger id="crew-drawer-agent" data-testid="crew-member-agent-select" size="sm" className="w-full">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value={PROJECT_DEFAULT_VALUE}>
												{t("crew.manage.projectDefault")}
											</SelectItem>
											{harness && !(AGENT_OPTIONS as readonly string[]).includes(harness) ? (
												<SelectItem value={harness}>{agentLabel(harness)}</SelectItem>
											) : null}
											{AGENT_OPTIONS.map((agentId) => (
												<SelectItem key={agentId} value={agentId}>
													{agentLabel(agentId)}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>

								<div>
									<label htmlFor="crew-drawer-model" className="mb-1.5 block text-xs text-muted-foreground">
										{t("crew.manage.model")}
									</label>
									{catalogModels.length > 0 || modelsQuery.isLoading ? (
										<Select
											value={model || PROJECT_DEFAULT_VALUE}
											disabled={modelsQuery.isLoading}
											onValueChange={(next) => {
												const value = next === PROJECT_DEFAULT_VALUE ? "" : next;
												setModel(value);
												if (!effortsOf(value).includes(effort)) setEffort("");
											}}
										>
											<SelectTrigger id="crew-drawer-model" data-testid="crew-member-model-select" size="sm" className="w-full">
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												<SelectItem value={PROJECT_DEFAULT_VALUE}>
													{t("crew.manage.projectDefault")}
												</SelectItem>
												{model && !catalogModels.some((m) => m.id === model) ? (
													<SelectItem value={model}>{model}</SelectItem>
												) : null}
												{catalogModels.map((item) => (
													<SelectItem key={item.id} value={item.id}>
														{agentModelDisplayLabel(harness, item.label || item.id)}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									) : (
										<Input
											id="crew-drawer-model"
											data-testid="crew-member-model-input"
											value={model}
											disabled={!harness && !model}
											onChange={(e) => setModel(e.target.value)}
											placeholder={t("crew.manage.projectDefault")}
											maxLength={256}
										/>
									)}
								</div>

								<div>
									<label htmlFor="crew-drawer-effort" className="mb-1.5 block text-xs text-muted-foreground">
										{t("crew.manage.effort")}
									</label>
									<Select
										value={effort || PROJECT_DEFAULT_VALUE}
										disabled={!effort && (!harness || effortChoices.length === 0)}
										onValueChange={(next) => setEffort(next === PROJECT_DEFAULT_VALUE ? "" : next)}
									>
										<SelectTrigger id="crew-drawer-effort" data-testid="crew-member-effort-select" size="sm" className="w-full">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value={PROJECT_DEFAULT_VALUE}>
												{t("crew.manage.projectDefault")}
											</SelectItem>
											{effort && !effortChoices.includes(effort) ? (
												<SelectItem value={effort}>{formatEffortLabel(effort, t)}</SelectItem>
											) : null}
											{effortChoices.map((level) => (
												<SelectItem key={level} value={level}>
													{formatEffortLabel(level, t)}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
							</div>

							<div>
								<label htmlFor="crew-drawer-instructions" className="mb-1.5 block text-xs text-muted-foreground">
									{t("crew.manage.memberInstructions")}
								</label>
								<Textarea
									id="crew-drawer-instructions"
									value={instructions}
									onChange={(e) => setInstructions(e.target.value)}
									rows={6}
									maxLength={20000}
									className="min-h-36"
								/>
							</div>
						</div>

						<div data-slot="dialog-footer" className={settingsDialogFooterClass}>
							<Button type="button" variant="secondary" disabled={saving} onClick={onCancel}>
								{t("common.cancel")}
							</Button>
							<Button type="submit" variant="primary" disabled={saving || !name.trim()}>
								{t("common.save")}
							</Button>
						</div>
					</form>
				) : null}
			</DialogContent>
		</Dialog>
	);
}

function CrewImportModal({
	open,
	projectId,
	members,
	importing,
	error,
	onOpenChange,
	onImport,
}: {
	open: boolean;
	projectId: string;
	members: readonly CrewMember[];
	importing: boolean;
	error?: string | null;
	onOpenChange: (open: boolean) => void;
	onImport: (paths: string[]) => Promise<void>;
}) {
	const { t } = useTranslation();
	const inShell = shellEnabled();
	const filesQuery = useCrewAgentFiles(projectId, open);
	const files = filesQuery.data ?? [];
	const alreadyImported = new Set(members.map((m) => m.importedFrom).filter(Boolean));
	const [selected, setSelected] = useState<Set<string>>(new Set());

	useEffect(() => {
		if (!open) setSelected(new Set());
	}, [open]);

	const toggle = (path: string) => {
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
	};

	return (
		<Dialog open={open} onOpenChange={(next) => { if (!importing) onOpenChange(next); }}>
			<DialogContent
				showCloseButton={false}
				data-testid="crew-import-modal"
				className={cn(settingsDialogContentClass, "w-[min(520px,calc(100vw-32px))]")}
			>
				<div data-slot="dialog-header" className={settingsDialogHeaderClass}>
					<DialogTitle className="text-subtitle font-semibold text-foreground">
						{inShell ? t("crew.manage.importAgents") : t("crew.manage.importTitle")}
					</DialogTitle>
					<DialogDescription className="text-control leading-snug text-muted-foreground">
						{t("crew.manage.importLead")}
					</DialogDescription>
				</div>

				<div data-slot="dialog-body" className={settingsDialogBodyClass}>
					{error ? (
						<p role="alert" className="mb-2 text-xs text-destructive">
							{error}
						</p>
					) : null}
					<div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
						{files.length === 0 ? (
							<p className="py-4 text-control text-passive">{t("crew.settings.importNone")}</p>
						) : (
							files.map((file) => {
								const checked = selected.has(file.path);
								const disabled = alreadyImported.has(file.path);
								const checkboxId = `crew-import-${file.path}`;
								return (
									<label
										key={file.path}
										htmlFor={checkboxId}
										className={cn(
											"flex items-center gap-2.5 rounded-sm px-2 py-1.5 hover:bg-interactive-hover",
											disabled && "opacity-50",
										)}
									>
										<Checkbox
											id={checkboxId}
											checked={checked}
											disabled={disabled}
											onCheckedChange={() => toggle(file.path)}
										/>
										<span className="min-w-0 flex-1">
											<span className="block truncate text-control text-foreground">{file.name}</span>
											{file.description ? (
												<span className="block truncate text-xs text-passive">{file.description}</span>
											) : null}
										</span>
									</label>
								);
							})
						)}
					</div>
				</div>

				<div data-slot="dialog-footer" className={settingsDialogFooterClass}>
					<Button type="button" variant="secondary" disabled={importing} onClick={() => onOpenChange(false)}>
						{t("common.cancel")}
					</Button>
					<Button
						type="button"
						variant="primary"
						disabled={importing || selected.size === 0}
						onClick={() => void onImport([...selected])}
					>
						{t("crew.manage.importCount", { count: selected.size })}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
