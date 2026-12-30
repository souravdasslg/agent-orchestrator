// Fork addition (Team). The Studio's room with the team in it.
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePageEscape } from "../../lib/shell/page-escape";
import { opensOffice } from "../../lib/studio/office-choice";
import type { InReach, OfficeApp } from "../../lib/studio/office-things";
import type { TeamActivity } from "../../lib/team/team-events";
import { type Teammate, YOUR_LOOK } from "../../lib/team/team-memory";
import { buildTeamRoom, PRESENCE_MARK, YOU } from "../../lib/team/team-room";
import type { RoomPick } from "../studio/room3d/room";
import type { RoomWords } from "../studio/room3d/screens";
import type { StudioStage, Vantage } from "../studio/studio-stage";
import { StudioCrewRow } from "../studio/StudioCrewRow";
import type { StudioTag } from "../studio/StudioRoom";
import { useOfficeSettings } from "../studio/useOfficeSettings";
import { useRoomKeys } from "../studio/useRoomKeys";
import { TeamPersonPanel } from "./TeamPersonPanel";
import { clockTime, nameOf, presenceWord, saysNow, stepWord } from "./team-words";
import "../studio/studio.css";

const StudioRoom = lazy(() => import("../studio/StudioRoom"));

/** How many steps the screen in the meeting room has lines for. */
const SCREEN_LINES = 5;
const APPS: readonly OfficeApp[] = ["board", "plan", "changes"];

export function TeamStudio({ teamName, others, you, sharing, steps, now, lost, onOpenSharing }: {
	teamName: string;
	others: readonly Teammate[];
	you: Teammate | undefined;
	sharing: boolean;
	/** The last hour, oldest first. */
	steps: readonly TeamActivity[];
	now: number;
	lost: boolean;
	onOpenSharing: () => void;
}) {
	const { t, i18n } = useTranslation();
	const stageRef = useRef<StudioStage | null>(null);
	const panelRef = useRef<HTMLElement>(null);
	const [picked, setPicked] = useState<string>();
	const [vantage, setVantage] = useState<Vantage | undefined>(() => (opensOffice() ? "inside" : undefined));
	const settings = useOfficeSettings();

	const members = useMemo(() => [{ id: YOU, name: t("team.you"), look: YOUR_LOOK }, ...others.map(({ id, name, look }) => ({ id, name, look }))], [others, t]);
	const selected = members.find(({ id }) => id === picked);
	const selectedId = selected?.id;
	const lineOf = useCallback((mate: Teammate) => (lost ? t("team.lastSeen", { time: clockTime(mate.last.at, i18n.language, { now }) }) : saysNow(mate, now, t)), [i18n.language, lost, now, t]);
	const model = useMemo(() => buildTeamRoom(others, you, (mate) => (mate.presence === "paused" ? t("team.room.taking") : saysNow(mate, now, t))), [now, others, t, you]);

	const tags = useMemo<StudioTag[]>(() => {
		const yours = you && you.presence !== "quiet" ? lineOf(you) : t("team.youHere");
		return [
			{ memberId: YOU, name: t("team.you"), mark: you && you.presence !== "quiet" && !lost ? PRESENCE_MARK[you.presence] : "idle", markLabel: t("team.youHere"), doing: yours, holdsPen: false },
			...others.map((mate) => {
				// Without a connection nobody can be said to be at work.
				const doing = lineOf(mate);
				return { memberId: mate.id, name: mate.name, mark: lost ? "off" as const : PRESENCE_MARK[mate.presence], markLabel: lost ? doing : presenceWord(mate.presence, t), doing, holdsPen: false };
			}),
		];
	}, [lineOf, lost, others, t, you]);

	const words = useMemo<RoomWords>(() => {
		const working = others.filter(({ presence }) => presence === "working").length;
		const lines = steps.slice(-SCREEN_LINES).reverse();
		return {
			title: teamName,
			columns: { todo: t("team.room.waiting"), doing: t(lost ? "team.room.wereWorking" : "team.room.working"), done: t("team.room.break") },
			more: (count) => t("studio.more", { count }),
			plan: t("team.now.title"),
			planState: lost ? "" : t("team.count.working", { count: working }),
			planTone: working > 0 && !lost ? "ready" : "quiet",
			planSteps: lines.map((step) => ({ text: `${nameOf(step.person, t)}: ${stepWord(step, t)}`, ownerId: step.person.you ? YOU : step.person.id })),
			monitor: { lead: t(sharing ? "team.room.sharing" : "team.room.notSharing"), tone: "ready" },
			point: { board: t("team.room.seeBoard"), plan: t("team.room.seeNow"), changes: t("team.room.chooseSharing") },
			hint: t("team.room.hint"),
		};
	}, [lost, others, sharing, steps, t, teamName]);
	const roomView = useMemo(() => ({ members, model, words, selectedId, apps: APPS, youId: YOU }), [members, model, selectedId, words]);

	const select = useCallback((id: string) => {
		setPicked(id);
		stageRef.current?.focus(id);
	}, []);
	const letGo = useCallback(() => {
		setPicked(undefined);
		stageRef.current?.home();
	}, []);
	const pick = (picked: RoomPick) => {
		if (picked.kind === "member") select(picked.memberId);
		else if (picked.kind === "changes") onOpenSharing();
		else {
			setPicked(undefined);
			stageRef.current?.lookAt(picked.kind);
		}
	};

	const use = (used: InReach) => {
		if (used.kind === "member") select(used.id);
		else if (used.kind === "app" && (used.id === "board" || used.id === "plan" || used.id === "changes")) pick({ kind: used.id });
	};

	usePageEscape({
		onDismissLayer: () => {
			if (stageRef.current?.walk?.leave()) return true;
			if (selectedId) letGo();
			else if (vantage === "above") stageRef.current?.walk?.start();
			else return false;
			return true;
		},
	});
	const ids = useMemo(() => members.map(({ id }) => id), [members]);
	useRoomKeys({ within: "[data-testid=team-page]", stageRef, panelRef, ids, selectedId, onSelect: select, onLetGo: letGo });

	const mate = selectedId === YOU ? you : others.find(({ id }) => id === selectedId);
	return (
		<div className="studio-body relative flex min-h-0 flex-1 overflow-hidden">
			<section aria-label={t("team.room.label")} className="studio-stage relative min-w-0 flex-1 overflow-hidden">
				<Suspense fallback={null}>
					<StudioRoom view={roomView} tags={tags} stageRef={stageRef} onPick={pick} onWholeRoom={letGo} office onVantage={setVantage} settings={settings} onUse={use} />
				</Suspense>
				<StudioCrewRow members={members} tags={tags} selectedId={selectedId} onSelect={(id) => (id === selectedId ? letGo() : select(id))} label={t("team.everyone")} brief={vantage === "inside"} />
			</section>
			{selected ? (
				<TeamPersonPanel
					ref={panelRef}
					name={selected.name}
					look={selected.look}
					line={tags.find(({ memberId }) => memberId === selectedId)?.doing ?? ""}
					agent={mate?.presence === "working" && !lost ? mate.last.agent.name : ""}
					steps={mate ? steps.filter(({ person }) => person.id === mate.id) : []}
					you={selectedId === YOU ? { sharing, onOpenSharing } : undefined}
					onBack={letGo}
				/>
			) : null}
		</div>
	);
}
