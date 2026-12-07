// Fork addition (Crew). The start screen's side of the crew: a Crew chip first
// in the composer's bottom row with a "Send to" menu (Crew, One agent), a
// "Joining" line in the tray under the composer naming who the request calls in, and a
// send that starts a crew job and opens its room. Sent to One agent, the page
// works exactly as before.
import { useNavigate } from "@tanstack/react-router";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCreateCrewJob, useCrewMembers } from "../../hooks/useCrew";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { newChatDraftScope, readChatSessionDraft } from "../../lib/chat-drafts";
import { crewUiEnabled } from "../../lib/crew/crew-flag";
import { hintCalling, linksIn, membersCalledBy } from "../../lib/crew/crew-match";
import { cn } from "../../lib/utils";
import { Bot } from "@/components/app-icons";
import type { CrewMember } from "../../types/crew";
import { TRIGGER_CLASS } from "../chat/TurnSettingsBar";
import { OptionMenu, OptionMenuContent, OptionMenuItem, OptionMenuLabel, OptionMenuTrigger } from "../ui/option-menu";
import { CrewFaceStack } from "./CrewFace";
import { crewProjectEligible } from "./CrewSidebarRow";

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
	send?: (text: string, attachments?: readonly unknown[]) => Promise<void>;
}

/** The start screen's crew pieces, or null where crews are off, the project is on another computer, or the page reports a problem. */
export function useCrewStart({ projectId, hostId, report }: { projectId: string; hostId?: string; report?: boolean }): CrewStart | null {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const possible = crewUiEnabled() && !report && !hostId;
	const workspace = useWorkspaceQuery({ enabled: possible }).data?.find((item) => item.id === projectId);
	const enabled = possible && workspace !== undefined && crewProjectEligible(workspace);
	const members = useCrewMembers(projectId, enabled).data ?? [];
	const create = useCreateCrewJob(projectId);
	const [sendTo, setSendTo] = useState<SendTo>(readSendTo);
	const [typed] = useState(() => new TypedText(possible ? readChatSessionDraft(newChatDraftScope(hostId)).composer.text : ""));
	if (!possible) return null;
	const ready = enabled && members.length > 0;

	const choose = (next: SendTo) => {
		setSendTo(next);
		try {
			localStorage.setItem(SEND_TO_KEY, next);
		} catch {
			// Blocked storage keeps the choice for this page only.
		}
	};
	const crew = ready && sendTo === "crew";
	return {
		chip: ready ? <CrewSendToChip members={members} sendTo={sendTo} onChoose={choose} /> : null,
		notice: crew ? <CrewJoining members={members} typed={typed} /> : null,
		onInput: typed.set,
		send: crew
			? async (body, attachments) => {
				if (attachments && attachments.length > 0) throw new Error(t("crew.room.noFiles"));
				const job = await create.mutateAsync(body);
				await navigate({ to: "/projects/$projectId/crew", params: { projectId }, search: { job: job.id } });
			}
			: undefined,
	};
}

/** The composer's settings with the Crew chip first; exactly the settings given while there is no chip. */
export function withCrewChip(start: CrewStart | null, settings: ReactNode): ReactNode {
	return start?.chip ? <>{start.chip}{settings}</> : settings;
}

function readSendTo(): SendTo {
	try {
		return localStorage.getItem(SEND_TO_KEY) === "agent" ? "agent" : "crew";
	} catch {
		return "crew";
	}
}

function CrewSendToChip({ members, sendTo, onChoose }: { members: readonly CrewMember[]; sendTo: SendTo; onChoose: (next: SendTo) => void }) {
	const { t } = useTranslation();
	const crew = sendTo === "crew";
	return (
		<OptionMenu>
			<OptionMenuTrigger
				aria-label={t("crew.start.sendTo")}
				className={cn(TRIGGER_CLASS, "gap-1.5 px-2", crew && "text-foreground")}
				data-crew-send-to={sendTo}
				data-testid="crew-start-chip"
				variant="ghost"
			>
				{crew ? <CrewFaceStack members={members} size="xs" ringClassName="ring-surface" /> : null}
				<span>{crew ? t("crew.room.chip") : t("crew.start.oneAgent")}</span>
			</OptionMenuTrigger>
			<OptionMenuContent align="start" className="chat-settings-menu w-80 text-xs!">
				<OptionMenuLabel>{t("crew.start.sendTo")}</OptionMenuLabel>
				<OptionMenuItem active={crew} className="items-start" onSelect={() => onChoose("crew")} radio>
					<span className="mt-0.5 flex w-10 shrink-0">
						<CrewFaceStack members={members} size="xs" ringClassName="ring-settings-menu" />
					</span>
					<span className="flex min-w-0 flex-col whitespace-normal">
						<span className="text-foreground">{t("crew.room.chip")}</span>
						<span className="text-muted-foreground">{t("crew.start.crewHint")}</span>
					</span>
				</OptionMenuItem>
				<OptionMenuItem active={!crew} className="items-start" onSelect={() => onChoose("agent")} radio>
					<span className="mt-0.5 flex w-10 shrink-0" aria-hidden="true">
						<Bot className="size-4 text-muted-foreground" />
					</span>
					<span className="flex min-w-0 flex-col whitespace-normal">
						<span className="text-foreground">{t("crew.start.oneAgent")}</span>
						<span className="text-muted-foreground">{t("crew.start.oneAgentHint")}</span>
					</span>
				</OptionMenuItem>
			</OptionMenuContent>
		</OptionMenu>
	);
}

/** "Joining" with the Captain's and the called members' faces, then why each was called. */
function CrewJoining({ members, typed }: { members: readonly CrewMember[]; typed: TypedText }) {
	const { t } = useTranslation();
	const text = useSyncExternalStore(typed.subscribe, typed.read);
	if (!text.trim()) return null;
	const captain = members.find((member) => member.role === "captain");
	const called = membersCalledBy(text, members);
	const figma = linksIn(text).some((link) => link.kind === "figma");
	const reasons = called.map((member) => {
		const hint = hintCalling(text, member) ?? "";
		if (figma && hint.includes("figma")) return t("crew.start.forFigma", { name: member.name });
		return t("crew.start.forHint", { name: member.name, hint });
	});
	return (
		<p className="ml-3 flex min-w-0 items-center gap-2 text-xs text-muted-foreground" data-testid="crew-start-joining">
			<span className="text-passive">{t("crew.start.joining")}</span>
			<CrewFaceStack members={captain ? [captain, ...called] : called} size="xs" max={4} />
			<span className="min-w-0 truncate">{reasons.length > 0 ? reasons.join(", ") : t("crew.start.captainPicks")}</span>
		</p>
	);
}
