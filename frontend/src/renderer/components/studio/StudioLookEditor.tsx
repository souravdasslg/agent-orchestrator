// Fork addition (Crew). Changes how a member looks, in the room and in every
// place their face shows.
import { useTranslation } from "react-i18next";
import { useSaveCrewMembers } from "../../hooks/useCrew";
import { apiErrorMessage } from "../../lib/api-client";
import { BOT_COLOR_LABEL_KEYS, isBotColor } from "../../lib/bot-palette";
import { CREW_COLORS, CREW_HATS, CREW_SKINS, crewLookToken, parseCrewLook } from "../../lib/crew/crew-looks";
import type { CrewMember } from "../../types/crew";
import { CrewFace } from "../crew/CrewFace";
import { Pressable } from "../ui/pressable";

export function StudioLookEditor({ projectId, member, members }: { projectId: string; member: CrewMember; members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	const save = useSaveCrewMembers(projectId);
	const look = parseCrewLook(member.look);
	const wear = (change: Partial<typeof look>) => save.mutate(members.map((each) => (each.id === member.id ? { ...each, look: crewLookToken({ ...look, ...change }) } : each)));
	const choices = [
		{ name: t("studio.look.color"), options: CREW_COLORS.map((color) => ({ id: color, label: isBotColor(color) ? t(BOT_COLOR_LABEL_KEYS[color]) : t("studio.look.gold"), picked: look.color === color, change: { color } })) },
		{ name: t("studio.look.hat"), options: CREW_HATS.map((hat) => ({ id: hat, label: t(`studio.look.hats.${hat}`), picked: look.hat === hat, change: { hat } })) },
		{ name: t("studio.look.skin"), options: CREW_SKINS.map((skin) => ({ id: String(skin), label: t("studio.look.skinTone", { n: skin }), picked: look.skin === skin, change: { skin } })) },
	];
	return (
		<div className="flex flex-col gap-2.5 border-b border-border px-4 py-3" data-testid="studio-look-editor">
			{choices.map(({ name, options }) => (
				<div key={name} role="group" aria-label={name} className="flex flex-wrap items-center gap-2">
					{options.map(({ id, label, picked, change }) => (
						<Pressable key={id} aria-label={label} aria-pressed={picked} title={label} disabled={save.isPending} className="studio-look-choice" onClick={() => wear(change)}>
							<CrewFace member={{ look: crewLookToken({ ...look, ...change }) }} size="md" />
						</Pressable>
					))}
				</div>
			))}
			{save.error ? <p role="alert" className="text-xs text-destructive">{apiErrorMessage(save.error)}</p> : null}
		</div>
	);
}
