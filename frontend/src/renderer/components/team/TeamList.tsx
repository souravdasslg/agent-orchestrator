// Fork addition (Team). The team as a list: everyone with their agents and
// their last hour, and beside it every step as it comes in.
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePageEscape } from "../../lib/shell/page-escape";
import type { TeamActivity } from "../../lib/team/team-events";
import { lastHour, type Teammate } from "../../lib/team/team-memory";
import { CrewFace } from "../crew/CrewFace";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { clockTime, doingWord, presenceWord, shortAge } from "./team-words";

/** Two minutes each. */
const BARS = 30;
const AGENTS = 4;
const STEPS = 100;
const EVERYONE = "";
const EVERYONE_VALUE = "*";

const ORDER = { working: 0, waiting: 0, paused: 1, quiet: 2 } as const;

export function TeamList({ everyone, steps, now, lost, since, children }: {
	everyone: readonly Teammate[];
	/** The last hour, oldest first. */
	steps: readonly TeamActivity[];
	now: number;
	lost: boolean;
	since: number | undefined;
	/** Shown in place of the lists while there is nobody to list. */
	children: ReactNode;
}) {
	const { t, i18n } = useTranslation();
	usePageEscape();
	const bars = useMemo(() => lastHour(steps, now, BARS), [now, steps]);
	const tallest = Math.max(1, ...[...bars.values()].flat());
	// Sorted by who is here, then by name, so rows don't trade places with every step.
	const people = [...everyone].sort((a, b) => ORDER[a.presence] - ORDER[b.presence] || a.name.localeCompare(b.name, i18n.language));

	return (
		<div className="team-scroll" data-testid="team-list">
			<div className="team-width">
				{since ? <p className="text-sm text-muted-foreground">{t("team.since", { time: clockTime(since, i18n.language, { now }) })}</p> : null}
				{people.length === 0 ? children : (
					<div className="team-columns">
						<section aria-labelledby="team-people">
							<h2 id="team-people" data-bhq-section-label="">{t("team.people.title")}</h2>
							<p className="team-sub" data-bhq-mono="">{t("team.people.note")}</p>
							<BridgePanel faceClassName="team-panel-face">
								<ul>
									{people.map((mate) => (
										<TeamListRow key={mate.id} mate={mate} counts={bars.get(mate.id)} tallest={tallest} now={now} lost={lost} />
									))}
								</ul>
							</BridgePanel>
						</section>
						<TeamNow people={people} steps={steps} now={now} />
					</div>
				)}
			</div>
		</div>
	);
}

function TeamListRow({ mate, counts, tallest, now, lost }: { mate: Teammate; counts: readonly number[] | undefined; tallest: number; now: number; lost: boolean }) {
	const { t, i18n } = useTranslation();
	const { presence, agents, last } = mate;
	const clock = (at: number) => clockTime(at, i18n.language, { now });
	const here = agents.filter((agent) => agent.presence !== "quiet");
	const shown = (here.length > 0 ? here : agents.slice(0, 1)).slice(0, AGENTS);
	const status = lost
		? t("team.lastSeen", { time: clock(last.at) })
		: presence === "paused"
			? t("team.pausedFor", { time: shortAge(now - last.at) })
			: presence === "quiet"
				? t("team.quietSince", { time: clock(last.at) })
				: presenceWord(presence, t);
	const total = counts?.reduce((sum, count) => sum + count, 0) ?? 0;
	return (
		<li className="team-row" data-team-person={mate.id} data-presence={presence}>
			<CrewFace member={mate} size="md" />
			<div className="min-w-0">
				<div className="flex flex-wrap items-center gap-x-2.5 text-control">
					<span className="truncate text-sm font-medium text-foreground">{mate.you ? t("team.you") : mate.name}</span>
					<span className="inline-flex items-center gap-1.5 text-muted-foreground">
						<span className="team-dot" data-presence={lost ? "quiet" : presence} aria-hidden="true" />
						{status}
					</span>
				</div>
				<ul className="team-agents">
					{shown.map((agent) => (
						<li key={agent.id}>
							<span className="truncate text-muted-foreground">{agent.name}</span>
							<span className="min-w-0">
								{agent.presence === "waiting"
									? presenceWord("waiting", t)
									: agent.presence === "working"
										? doingWord(agent.last.doing, t)
										: t("team.lastDid", { doing: lowerFirst(doingWord(agent.last.doing, t), i18n.language) })}
							</span>
							<span data-bhq-mono="">{lost ? clock(agent.last.at) : shortAge(now - agent.last.at)}</span>
						</li>
					))}
					{here.length > shown.length ? <li className="text-muted-foreground">{t("studio.more", { count: here.length - shown.length })}</li> : null}
				</ul>
			</div>
			<div className="team-bars" role="img" aria-label={t("team.steps", { count: total })}>
				{counts?.map((count, index) => (
					// A bar is its slice of the hour: its place is its key.
					<i key={index} style={{ height: count > 0 ? `${Math.max(12, (count / tallest) * 100)}%` : 0 }} />
				))}
			</div>
		</li>
	);
}

const lowerFirst = (text: string, locale: string) => text.charAt(0).toLocaleLowerCase(locale) + text.slice(1);

function TeamNow({ people, steps, now }: { people: readonly Teammate[]; steps: readonly TeamActivity[]; now: number }) {
	const { t, i18n } = useTranslation();
	const [paused, setPaused] = useState<readonly TeamActivity[]>();
	const [chosen, setChosen] = useState(EVERYONE);
	const personId = people.some(({ id }) => id === chosen) ? chosen : EVERYONE;
	const shown = (paused ?? steps).filter(({ person }) => personId === EVERYONE || person.id === personId).slice(-STEPS).reverse();
	return (
		<section aria-labelledby="team-now">
			<h2 id="team-now" data-bhq-section-label="">{t("team.now.title")}</h2>
			<p className="team-sub" data-bhq-mono="">{t("team.now.note")}</p>
			<BridgePanel faceClassName="team-panel-face">
				<div className="flex items-center gap-2 py-3">
					<Select value={personId || EVERYONE_VALUE} onValueChange={(value) => setChosen(value === EVERYONE_VALUE ? EVERYONE : value)}>
						<SelectTrigger aria-label={t("team.now.filter")} size="sm" className="min-w-0 flex-1">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={EVERYONE_VALUE}>{t("team.now.everyone")}</SelectItem>
							{people.map(({ id, name, you }) => (
								<SelectItem key={id} value={id}>{you ? t("team.you") : name}</SelectItem>
							))}
						</SelectContent>
					</Select>
					<Button type="button" size="sm" variant="secondary" aria-pressed={paused !== undefined} onClick={() => setPaused(paused ? undefined : steps)}>
						{t(paused ? "team.now.resume" : "team.now.pause")}
					</Button>
				</div>
				<ol className="team-steps">
					{shown.map(({ id, at, person, state, doing }) => (
						<li key={id}>
							<time dateTime={new Date(at).toISOString()} data-bhq-mono="">{clockTime(at, i18n.language, { seconds: true, now })}</time>
							<span className="team-step-name truncate font-medium text-foreground">{person.you ? t("team.you") : person.name}</span>
							<span className="min-w-0 flex-1 truncate">{state === "waiting" ? presenceWord("waiting", t) : doingWord(doing, t)}</span>
						</li>
					))}
				</ol>
			</BridgePanel>
		</section>
	);
}
