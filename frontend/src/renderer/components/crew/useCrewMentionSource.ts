// Fork addition (Crew). The @ menu's crew members, for every composer that can call someone on a job.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import { crewStartMentionSuggestions } from "./CrewStartStrip";

export function useCrewMentionSource(job: Pick<CrewJob, "seats">, crew: readonly CrewMember[], projectName: string): ComposerMentionSource {
	const { t } = useTranslation();
	const seatedIds = job.seats.filter((seat) => !seat.standby).map((seat) => seat.memberId).join("\n");
	return useMemo(() => {
		const seated = new Set(seatedIds.split("\n").filter(Boolean));
		return {
			onQuery: () => undefined,
			candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
			workspaceName: projectName,
			customSuggestions: (query: string) =>
				crewStartMentionSuggestions(crew, seated, query, {
					section: t("crew.panel.title"),
					alreadyIn: t("crew.start.alreadyIn"),
				}),
		};
	}, [crew, projectName, seatedIds, t]);
}
