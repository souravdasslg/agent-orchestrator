// Fork addition (Crew). The start screen's side of the crew: a Crew chip first
// in the composer's bottom row with a "Send to" menu (Crew, One agent), a
// "Joining" line in the tray under the composer naming who the request calls in, and a
// send that starts a crew job and opens its room. Sent to One agent, the page
// works exactly as before.
import { useNavigate } from "@tanstack/react-router";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCreateCrewJob, useCrewJobsAvailable, useCrewMembers } from "../../hooks/useCrew";
import { newChatDraftScope, readChatSessionDraft } from "../../lib/chat-drafts";
import { captainOf } from "../../lib/crew/crew-jobs";
import { callsFor } from "../../lib/crew/crew-match";
import { readCrewPref, writeCrewPref } from "../../lib/crew/crew-prefs";
import { whenCrew } from "../../lib/crew/crew-scope";
import { cn } from "../../lib/utils";
import { Bot } from "@/components/app-icons";
import type { CrewMember } from "../../types/crew";
import { CHAT_MENU_CLASS, TRIGGER_CLASS } from "../chat/TurnSettingsBar";
import { OptionMenu, OptionMenuContent, OptionMenuItem, OptionMenuLabel, OptionMenuTrigger } from "../ui/option-menu";
import { CrewFaceStack } from "./CrewFace";

type SendTo = "crew" | "agent";

const SEND_TO_KEY = "ao.crew.sendTo";

/** What is typed, kept outside React state so a keystroke redraws only the Joining line, not the whole start page. */
class TypedText {
	private listeners = new Set<() => void>();
	constructor(public text: string) {}
	readonly set = (text: string) => {
		if (text === this.text) return;
		this.text = text;
		for (const listener of this.listeners) listener();
	};
	readonly subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	readonly read = () => this.text;
}

export interface CrewStart {
	/** Null until the project's crew has loaded, and where this project can't have one. */
	chip: ReactNode;
	/** In the tray under the composer, after the project: who the request calls in. */
	notice: ReactNode;
	/** Given from the first render, so what is typed before the crew loads still counts. */
	onInput: (text: string) => void;
	/** Present while the send goes to the crew. */
	send?: (text: string) => Promise<void>;
	/** Why files can't be attached, while the send goes to the crew: the composer holds the send and says so by the files. */
	attachmentsRefusal?: string;
}

function useCrewStartLive({ projectId, hostId, report }: { projectId: string; hostId?: string; report?: boolean }): CrewStart | null {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const possible = !report && !hostId;
	const enabled = useCrewJobsAvailable(projectId, possible) === true && possible;
	const members = useCrewMembers(projectId, enabled).data ?? [];
	const create = useCreateCrewJob(projectId);
	const [sendTo, setSendTo] = useState<SendTo>(() => (readCrewPref(SEND_TO_KEY) === "agent" ? "agent" : "crew"));
	const [typed] = useState(() => new TypedText(possible ? readChatSessionDraft(newChatDraftScope(hostId)).composer.text : ""));
	if (!possible) return null;
	const ready = enabled && members.length > 0;
	const choose = (next: SendTo) => {
		setSendTo(next);
		writeCrewPref(SEND_TO_KEY, next);
	};
	const crew = ready && sendTo === "crew";
	return {
		chip: ready ? <CrewSendToChip members={members} sendTo={sendTo} onChoose={choose} /> : null,
		notice: crew ? <CrewJoining members={members} typed={typed} /> : null,
		onInput: typed.set,
		send: crew
			? async (body) => {
				const job = await create.mutateAsync(body);
				await navigate({ to: "/projects/$projectId/crew", params: { projectId }, search: { job: job.id } });
			}
			: undefined,
		attachmentsRefusal: crew ? t("crew.room.noFiles") : undefined,
	};
}

/** The start screen's next send goes to the crew (its Crew chip on). */
export function sendNextToCrew(): void {
	writeCrewPref(SEND_TO_KEY, "crew");
}

/** The start screen's crew pieces, or null where crews are off, the project is on another computer, or the page reports a problem. */
export const useCrewStart: typeof useCrewStartLive = whenCrew(useCrewStartLive, () => null);

/** The composer's settings with the Crew chip first; exactly the settings given while there is no chip. */
export function withCrewChip(start: CrewStart | null, settings: ReactNode): ReactNode {
	return start?.chip ? <>{start.chip}{settings}</> : settings;
}

function CrewSendToChip({ members, sendTo, onChoose }: { members: readonly CrewMember[]; sendTo: SendTo; onChoose: (next: SendTo) => void }) {
	const { t } = useTranslation();
	const crew = sendTo === "crew";
	const options: Array<{ value: SendTo; icon: ReactNode; title: string; hint: string }> = [
		{ value: "crew", icon: <CrewFaceStack members={members} ringClassName="ring-settings-menu" />, title: t("crew.room.chip"), hint: t("crew.start.crewHint") },
		{ value: "agent", icon: <Bot className="size-4 text-muted-foreground" />, title: t("crew.start.oneAgent"), hint: t("crew.start.oneAgentHint") },
	];
	return (
		<OptionMenu>
			<OptionMenuTrigger
				aria-label={t("crew.start.sendTo")}
				className={cn(
					TRIGGER_CLASS,
					"h-[26px] gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium",
					crew ? "bg-[var(--shell-surface-raised,var(--accent))] text-foreground shadow-[inset_0_0_0_1px_var(--border)]" : "text-muted-foreground",
				)}
				data-crew-send-to={sendTo}
				data-testid="crew-start-chip"
				variant="ghost"
			>
				{crew ? <CrewFaceStack members={members} ringClassName="ring-surface" /> : <Bot className="size-3.5 text-muted-foreground" aria-hidden="true" />}
				<span>{crew ? t("crew.room.chip") : t("crew.start.oneAgent")}</span>
			</OptionMenuTrigger>
			<OptionMenuContent align="start" className={cn(CHAT_MENU_CLASS, "w-80")}>
				<OptionMenuLabel>{t("crew.start.sendTo")}</OptionMenuLabel>
				{options.map((option) => (
					<OptionMenuItem key={option.value} active={sendTo === option.value} className="items-start" onSelect={() => onChoose(option.value)} radio>
						<span className="mt-0.5 flex w-10 shrink-0" aria-hidden="true">{option.icon}</span>
						<span className="flex min-w-0 flex-col whitespace-normal">
							<span className="text-foreground">{option.title}</span>
							<span className="text-muted-foreground">{option.hint}</span>
						</span>
					</OptionMenuItem>
				))}
			</OptionMenuContent>
		</OptionMenu>
	);
}

/** Read-only "Joining" pill bar: Captain always first, then each routed member and why. */
function CrewJoining({ members, typed }: { members: readonly CrewMember[]; typed: TypedText }) {
	const { t } = useTranslation();
	const text = useSyncExternalStore(typed.subscribe, typed.read);
	if (!text.trim()) return null;
	const captain = captainOf(members);
	const calls = callsFor(text, members);
	const called = calls.map((call) => call.member);
	const reasons = calls.map(({ member, hint, link }) =>
		link?.kind === "figma" ? t("crew.start.forFigma", { name: member.name }) : t("crew.start.forHint", { name: member.name, hint }));
	return (
		<div
			className="ml-3 inline-flex min-w-0 items-center gap-2 rounded-full bg-[var(--shell-card,var(--card))] py-0.5 pl-2.5 pr-3 text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]"
			data-testid="crew-start-joining"
			data-crew-readonly="true"
		>
			<span className="shrink-0 font-medium text-[var(--shell-faint,var(--color-text-passive))]">{t("crew.start.joining")}</span>
			<CrewFaceStack members={captain ? [captain, ...called] : called} max={4} />
			<span className="min-w-0 truncate text-[var(--shell-row-text,var(--foreground))]">{reasons.length > 0 ? reasons.join(", ") : t("crew.start.captainPicks")}</span>
		</div>
	);
}
