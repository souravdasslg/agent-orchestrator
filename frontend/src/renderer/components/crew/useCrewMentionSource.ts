// Fork addition (Crew). The @ menu's crew members, for every composer that can call someone on a job.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import { crewStartMentionSuggestions } from "./CrewStartStrip";

/** `alreadyIn` is read on every query, for a composer whose own text calls members in. */
export function crewMentionSource({ crew, alreadyIn, labels, workspaceName }: {
	crew: readonly CrewMember[];
	alreadyIn: () => ReadonlySet<string>;
	labels: Parameters<typeof crewStartMentionSuggestions>[3];
	workspaceName?: string;
}): ComposerMentionSource {
	return {
		onQuery: () => undefined,
		candidates: { people: crew.map((member) => ({ userId: member.id, name: member.name, present: true, inSession: true })), teams: [] },
		workspaceName,
		customSuggestions: (query) => crewStartMentionSuggestions(crew, alreadyIn(), query, labels),
	};
}

export function useCrewMentionSource(job: Pick<CrewJob, "seats">, crew: readonly CrewMember[], projectName: string): ComposerMentionSource {
	const { t } = useTranslation();
	const seatedIds = job.seats.filter((seat) => !seat.standby).map((seat) => seat.memberId).join("\n");
	return useMemo(() => {
		const seated = new Set(seatedIds.split("\n").filter(Boolean));
		return crewMentionSource({
			crew,
			alreadyIn: () => seated,
			labels: { section: t("crew.panel.title"), alreadyIn: t("crew.start.alreadyIn") },
			workspaceName: projectName,
		});
	}, [crew, projectName, seatedIds, t]);
}
