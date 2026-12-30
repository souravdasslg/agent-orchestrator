// Fork addition (Team). One person beside the room: what they are doing, and
// their latest steps.
import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import type { TeamActivity } from "../../lib/team/team-events";
import { CrewFace } from "../crew/CrewFace";
import { Button } from "../ui/button";
import { clockTime, doingWord, presenceWord } from "./team-words";

const STEPS = 30;

export function TeamPersonPanel({ ref, name, look, line, agent, steps, you, onBack }: {
	ref: Ref<HTMLElement>;
	name: string;
	look: string;
	line: string;
	/** Named while the person is at work. */
	agent: string;
	/** Oldest first. */
	steps: readonly TeamActivity[];
	/** Set on your own panel. */
	you?: { sharing: boolean; onOpenSharing: () => void };
	onBack: () => void;
}) {
	const { t, i18n } = useTranslation();
	const shown = steps.slice(-STEPS).reverse();
	return (
		<aside ref={ref} aria-label={name} className="studio-panel team-person" data-testid="team-person">
			<header className="flex items-center gap-3">
				<CrewFace member={{ look }} size="md" />
				<div className="min-w-0">
					<h2 className="truncate text-subtitle font-medium text-foreground">{name}</h2>
					<p className="text-control text-muted-foreground">{agent ? t("team.person.with", { doing: line, agent }) : line}</p>
				</div>
			</header>
			{you ? (
				<div className="team-person-you">
					<p className="min-w-0 flex-1 text-control text-muted-foreground">{t(you.sharing ? "team.room.sharing" : "team.person.notSharing")}</p>
					<Button type="button" size="sm" variant="secondary" onClick={you.onOpenSharing}>{t("team.openSettings")}</Button>
				</div>
			) : null}
			{shown.length > 0 ? (
				<section className="flex min-h-0 flex-1 flex-col gap-2">
					<h3 data-bhq-section-label="">{t("team.person.steps")}</h3>
					<ol className="team-steps">
						{shown.map(({ id, at, state, doing }) => (
							<li key={id}>
								<span className="min-w-0 flex-1 truncate">{state === "waiting" ? presenceWord("waiting", t) : doingWord(doing, t)}</span>
								<time dateTime={new Date(at).toISOString()} data-bhq-mono="">{clockTime(at, i18n.language, { seconds: true })}</time>
							</li>
						))}
					</ol>
				</section>
			) : <span className="flex-1" />}
			<Button type="button" size="sm" variant="secondary" onClick={onBack}>{t("team.person.back")}</Button>
		</aside>
	);
}
