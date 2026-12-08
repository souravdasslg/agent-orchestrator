// Fork addition (Crew). The Crew page of a local project's settings: the
// project's crew, one settings row each (face, what the member does, what
// calls it in), an editor per member, Add member, and helpers imported from the
// project's .claude/agents. Changes save as they are made, like Scripts. The
// Captain plans every job, so it can't be removed.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewAgentFiles, useCrewMembers, useSaveCrewMembers } from "../../hooks/useCrew";
import { apiErrorMessage } from "../../lib/api-client";
import { BOT_CHARACTERS, botLookToken, nextBotColor, parseBotLook } from "../../lib/bot-palette";
import type { CrewAgentFile, CrewMember } from "../../types/crew";
import type { ProjectSettingsSaveState } from "../ProjectSettingsForm";
import { SettingsRow } from "../settings/SettingsRow";
import { SettingsSection } from "../settings/SettingsSection";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { CrewFace } from "./CrewFace";

export function CrewProjectSettings({ projectId, onSaveState }: { projectId: string; onSaveState: (state: ProjectSettingsSaveState) => void }) {
	const { t } = useTranslation();
	const members = useCrewMembers(projectId);
	const save = useSaveCrewMembers(projectId);
	/** The member being edited; one not on the crew yet is a new one. */
	const [editing, setEditing] = useState<CrewMember | null>(null);
	const [importOpen, setImportOpen] = useState(false);
	const files = useCrewAgentFiles(projectId, importOpen);
	const crew = members.data ?? [];
	const draft = editing && !crew.some((member) => member.id === editing.id) ? editing : null;
	const adding = draft !== null;

	const persist = async (next: CrewMember[]): Promise<void> => {
		onSaveState({ phase: "saving" });
		try {
			await save.mutateAsync(next);
			onSaveState({ phase: "saved" });
		} catch (error) {
			onSaveState({ phase: "failed", error: apiErrorMessage(error), retry: () => void persist(next) });
		}
	};
	const close = () => setEditing(null);
	const importFile = (file: CrewAgentFile) => void persist([...crew, newMember(projectId, crew, file.name, file)]);

	if (members.error) return <p className="text-sm text-error" role="alert">{t("crew.room.error", { message: members.error.message })}</p>;
	if (!members.data) return <p className="text-sm text-settings-muted" role="status">{t("crew.room.loading")}</p>;

	const rows = draft ? [...crew, draft] : crew;
	return (
		<div className="flex flex-col gap-4" data-testid="crew-settings">
			<SettingsSection title={t("crew.panel.title")} titleHidden grouped>
				{rows.map((member) =>
					editing?.id === member.id ? (
						<CrewMemberEditor
							key={member.id}
							member={member}
							onCancel={close}
							onRemove={member.role === "captain" || adding ? undefined : () => {
								close();
								void persist(crew.filter((item) => item.id !== member.id));
							}}
							onSave={(next) => {
								close();
								void persist(adding ? [...crew, { ...next, id: freeId(next.name, crew) }] : crew.map((item) => (item.id === next.id ? next : item)));
							}}
						/>
					) : (
						<SettingsRow
							key={member.id}
							data-crew-member={member.id}
							description={member.description || undefined}
							label={member.name}
							leading={<CrewFace member={member} size="md" />}
						>
							<span className="w-50 truncate text-xs text-settings-muted">
								<span className="text-passive">{t("crew.settings.calledFor")} </span>
								{member.role === "captain" ? t("crew.settings.everyJob") : member.callWhen.join(", ") || t("crew.settings.whenAsked")}
							</span>
							<Button disabled={editing !== null} onClick={() => setEditing(member)} size="sm" type="button" variant="ghost">
								{t("crew.settings.edit")}
							</Button>
						</SettingsRow>
					),
				)}
			</SettingsSection>
			<div className="flex flex-wrap gap-2">
				<Button disabled={editing !== null} onClick={() => setEditing(newMember(projectId, crew, t("crew.settings.newName")))} size="sm" type="button" variant="secondary">{t("crew.settings.add")}</Button>
				<Button aria-expanded={importOpen} onClick={() => setImportOpen((open) => !open)} size="sm" type="button" variant="ghost">{t("crew.settings.import")}</Button>
			</div>
			{importOpen ? (
				<SettingsSection title={t("crew.settings.import")} titleHidden grouped>
					{files.data?.length === 0 ? <p className="settings-content-row text-sm text-settings-muted">{t("crew.settings.importNone")}</p> : null}
					{(files.data ?? []).map((file) => {
						const added = crew.some((member) => member.name.toLowerCase() === file.name.toLowerCase());
						return (
							<SettingsRow key={file.path} data-crew-agent-file={file.name} description={file.description} label={file.name}>
								<Button disabled={added || editing !== null} onClick={() => importFile(file)} size="sm" type="button" variant="ghost">
									{added ? t("crew.settings.added") : t("crew.settings.addOne")}
								</Button>
							</SettingsRow>
						);
					})}
				</SettingsSection>
			) : null}
		</div>
	);
}

function CrewMemberEditor({ member, onSave, onCancel, onRemove }: {
	member: CrewMember;
	onSave: (member: CrewMember) => void;
	onCancel: () => void;
	/** Absent for the Captain and a member not saved yet. */
	onRemove?: () => void;
}) {
	const { t } = useTranslation();
	const [name, setName] = useState(member.name);
	const [description, setDescription] = useState(member.description);
	const [callWhen, setCallWhen] = useState(member.callWhen.join(", "));
	const [instructions, setInstructions] = useState(member.instructions);
	const [writes, setWrites] = useState(member.access === "writes");
	const captain = member.role === "captain";
	const id = `crew-member-${member.id}`;
	return (
		<form
			className="settings-content-row flex flex-col gap-3"
			data-crew-member-editor={member.id}
			onSubmit={(event) => {
				event.preventDefault();
				if (!name.trim()) return;
				onSave({
					...member,
					name: name.trim(),
					description: description.trim(),
					callWhen: callWhen.split(",").map((hint) => hint.trim()).filter(Boolean),
					instructions: instructions.trim(),
					access: writes ? "writes" : "reads",
				});
			}}
		>
			<div className="flex items-center gap-3">
				<CrewFace member={member} size="md" />
				<div className="grid min-w-0 flex-1 grid-cols-2 gap-3">
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-name`}>{t("crew.settings.name")}</Label>
						<Input autoFocus id={`${id}-name`} maxLength={40} onChange={(event) => setName(event.target.value)} required value={name} />
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-does`}>{t("crew.settings.does")}</Label>
						<Input id={`${id}-does`} maxLength={200} onChange={(event) => setDescription(event.target.value)} value={description} />
					</div>
				</div>
			</div>
			{captain ? null : (
				<div className="flex flex-col gap-1.5">
					<Label htmlFor={`${id}-when`}>{t("crew.settings.calledFor")}</Label>
					<Input id={`${id}-when`} onChange={(event) => setCallWhen(event.target.value)} placeholder={t("crew.settings.callWhenPlaceholder")} value={callWhen} />
				</div>
			)}
			<div className="flex flex-col gap-1.5">
				<Label htmlFor={`${id}-instructions`}>{t("crew.settings.instructions")}</Label>
				<Textarea className="min-h-20" id={`${id}-instructions`} maxLength={20000} onChange={(event) => setInstructions(event.target.value)} rows={4} value={instructions} />
			</div>
			{captain ? null : (
				<div className="flex items-center gap-2.5">
					<Switch checked={writes} id={`${id}-writes`} onCheckedChange={setWrites} />
					<Label className="flex flex-col items-start gap-0.5" htmlFor={`${id}-writes`}>
						<span>{t("crew.settings.writes")}</span>
						<span className="text-xs font-normal text-settings-muted">{t("crew.settings.writesHint")}</span>
					</Label>
				</div>
			)}
			<div className="flex items-center gap-2">
				{onRemove ? <Button onClick={onRemove} size="sm" type="button" variant="destructive">{t("crew.settings.remove")}</Button> : null}
				<span className="flex-1" />
				<Button onClick={onCancel} size="sm" type="button" variant="ghost">{t("crew.settings.cancel")}</Button>
				<Button disabled={!name.trim()} size="sm" type="submit" variant="primary">{t("crew.settings.save")}</Button>
			</div>
		</form>
	);
}

/** The member's name as an id no other member has: "Docs writer" is docs-writer, then docs-writer-2. */
function freeId(name: string, crew: readonly CrewMember[]): string {
	const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "member";
	let id = base;
	for (let index = 2; crew.some((member) => member.id === id); index += 1) id = `${base}-${index}`;
	return id;
}

/** A member with the next free colour and face; a new one gets its id again from the name it is saved under. */
function newMember(projectId: string, crew: readonly CrewMember[], name: string, from?: CrewAgentFile): CrewMember {
	const looks = crew.map((member) => member.look);
	const characters = new Set(looks.map((look) => parseBotLook(look).character));
	const character = BOT_CHARACTERS.find((item) => !characters.has(item)) ?? BOT_CHARACTERS[crew.length % BOT_CHARACTERS.length];
	return {
		id: freeId(name, crew),
		projectId,
		name,
		role: "member",
		look: botLookToken(nextBotColor(looks), character),
		description: from?.description ?? "",
		instructions: from?.instructions ?? "",
		callWhen: [],
		access: from ? "reads" : "writes",
		builtIn: false,
		position: crew.length,
		...(from ? { importedFrom: from.path } : {}),
	};
}
