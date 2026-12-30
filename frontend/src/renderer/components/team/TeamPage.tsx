// Fork addition (Team). What everyone's agents are doing: as people in the
// Studio's room, or as a list. It knows only the simple steps a team program
// on this computer passes on, and listens only while this page is open.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SlidersHorizontal, Users } from "@/components/app-icons";
import { readCrewPref, writeCrewPref } from "../../lib/crew/crew-prefs";
import { useClockNowMs } from "../../lib/format-time";
import { stepsIn, teammates } from "../../lib/team/team-memory";
import { teamProgramQuery, useTeamLink } from "../../lib/team/team-link";
import { useTeamFeed } from "../../lib/team/useTeamFeed";
import { useUiStore } from "../../stores/ui-store";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { ShellHeader } from "../shell/ShellHeader";
import { Button } from "../ui/button";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { TeamList } from "./TeamList";
import { TeamStudio } from "./TeamStudio";
import { clockTime } from "./team-words";
import "./team.css";

const VIEW_KEY = "ao.team.view";
type TeamView = "studio" | "list";

/** Until someone is heard, and whenever the team can't be. */
function TeamNote({ title, body, children }: { title: string; body?: string; children?: React.ReactNode }) {
	return (
		<BridgePanel className="team-note" faceClassName="team-note-face" data-testid="team-note">
			<Users className="size-icon-lg shrink-0 text-muted-foreground" aria-hidden="true" />
			<div className="min-w-0 flex-1">
				<h2 className="text-subtitle font-medium text-foreground">{title}</h2>
				{body ? <p className="text-control text-muted-foreground">{body}</p> : null}
			</div>
			{children}
		</BridgePanel>
	);
}

export function TeamPage() {
	const { t, i18n } = useTranslation();
	const link = useTeamLink((state) => state.link);
	const setWorking = useTeamLink((state) => state.setWorking);
	const openGlobalSettings = useUiStore((state) => state.openGlobalSettings);
	const [view, setView] = useState<TeamView>(() => (readCrewPref(VIEW_KEY) === "list" ? "list" : "studio"));
	const program = useQuery(teamProgramQuery(link));
	const feed = useTeamFeed(program.data?.events);
	const { status, lostAt, hello, memory } = feed;
	const lost = status === "lost";
	// Ages are counted in seconds in the list, and the room only needs to notice a pause.
	const clock = useClockNowMs(!lost, view === "list" ? 1_000 : 10_000);
	const now = lost && lostAt ? lostAt : clock;

	const everyone = useMemo(() => teammates(memory, now), [memory, now]);
	const others = useMemo(() => everyone.filter(({ you }) => !you), [everyone]);
	const steps = useMemo(() => stepsIn(memory.recent), [memory.recent]);
	const working = others.filter(({ presence }) => presence === "working").length;

	useEffect(() => setWorking(lost ? 0 : working), [lost, setWorking, working]);
	useEffect(() => () => setWorking(0), [setWorking]);

	const showView = (next: TeamView) => {
		setView(next);
		writeCrewPref(VIEW_KEY, next);
	};
	const openSharing = () => openGlobalSettings("teams");

	const name = hello?.name || program.data?.name || link?.name || "";
	const closed = !program.data && program.isError;
	const listening = hello?.listening;
	const trouble = !lost && listening && listening !== "on" ? listening : undefined;
	const counts = others.length > 0 && !lost ? [t("team.count.working", { count: working }), t("team.count.away", { count: others.length - working })].join(", ") : undefined;

	return (
		<div className="team-page" data-testid="team-page" data-team-view={view}>
			<BridgeHorizon />
			<ShellHeader
				data-testid="team-header"
				title={t("team.title")}
				meta={counts ? <span data-bhq-readout="" role="status" data-testid="team-counts">{counts}</span> : undefined}
				actions={
					<>
						<Tabs value={view} onValueChange={(value) => showView(value as TeamView)}>
							<TabsList variant="segmented" aria-label={t("team.view.label")}>
								<TabsTrigger value="studio">{t("team.view.studio")}</TabsTrigger>
								<TabsTrigger value="list">{t("team.view.list")}</TabsTrigger>
							</TabsList>
						</Tabs>
						<Button type="button" size="sm" variant="secondary" data-testid="team-open-sharing" onClick={openSharing}>
							<SlidersHorizontal className="size-icon-sm" aria-hidden="true" />
							<span className="bhq-hdr-label">{t("team.sharing")}</span>
						</Button>
					</>
				}
			/>
			{closed ? (
				<div className="team-scroll">
					<TeamNote title={t("team.closed.title", { name })} body={t("team.closed.body")}>
						<Button type="button" size="sm" variant="secondary" disabled={program.isFetching} onClick={() => void program.refetch()}>
							{t("team.tryAgain")}
						</Button>
					</TeamNote>
				</div>
			) : (
				<>
					{lost && lostAt ? (
						<div className="team-lost" role="status" data-testid="team-lost">
							<p>{hello ? t("team.lost", { time: clockTime(lostAt, i18n.language) }) : t("team.trouble.connecting")}</p>
							<Button type="button" size="sm" variant="secondary" onClick={feed.tryNow}>{t("team.tryNow")}</Button>
						</div>
					) : null}
					{trouble ? (
						<div className="team-lost" data-tone={trouble === "noKey" || trouble === "refused" ? undefined : "quiet"} role="status" data-testid="team-trouble">
							<p>{t(`team.trouble.${trouble}`)}</p>
							{trouble === "connecting" ? null : <Button type="button" size="sm" variant="secondary" onClick={openSharing}>{t("team.openSettings")}</Button>}
						</div>
					) : null}
					{view === "studio" ? (
						<TeamStudio
							teamName={name}
							others={others}
							you={everyone.find(({ you }) => you)}
							sharing={hello?.sharing ?? false}
							steps={steps}
							now={now}
							lost={lost}
							onOpenSharing={openSharing}
						/>
					) : (
						<TeamList everyone={everyone} steps={steps} now={now} lost={lost} since={hello?.since}>
							{status === "live" && everyone.length === 0 && !trouble ? <TeamNote title={t("team.empty.title")} body={t("team.empty.body")} /> : null}
						</TeamList>
					)}
				</>
			)}
		</div>
	);
}
