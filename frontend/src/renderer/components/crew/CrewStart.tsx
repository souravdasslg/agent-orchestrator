// Fork addition (Crew). The start screen's side of the crew: a Crew chip first
// in the composer's bottom row with a "Send to" menu (Crew, One agent), the
// crew face strip above the composer (Option B, polish-start-strip.html), the
// @crew suggestion list (polish-start-at.html), a quiet hint below the box,
// and a send that forwards mentions to createJob and opens the job's room.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useState, useSyncExternalStore, type MutableRefObject, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCreateCrewJob, useCrewJobsAvailable, useCrewMembers } from "../../hooks/useCrew";
import { workspaceQueryOptions } from "../../hooks/useWorkspaceQuery";
import { newChatDraftScope, readChatSessionDraft } from "../../lib/chat-drafts";
import type { ComposerMention } from "../../lib/cloud-mentions";
import { mentionsIn } from "../../lib/crew/crew-match";
import { formatCrewMemberConfig } from "../../lib/crew/crew-model-label";
import { readCrewPref, writeCrewPref } from "../../lib/crew/crew-prefs";
import { whenCrew } from "../../lib/crew/crew-scope";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { cn } from "../../lib/utils";
import { Bot, Users } from "@/components/app-icons";
import type { CrewMember } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { isQuickSessionWorkspace } from "../shell/SessionCrumb";
import type { ChatComposerHandle, ComposerMentionSource } from "../chat/ChatComposer";
import { CHAT_MENU_CLASS, TRIGGER_CLASS } from "../chat/TurnSettingsBar";
import { Button } from "../ui/button";
import { OptionMenu, OptionMenuContent, OptionMenuItem, OptionMenuLabel, OptionMenuTrigger } from "../ui/option-menu";
import { CrewFace, CrewFaceStack } from "./CrewFace";
import {
	composerMentionsFromText,
	crewStartMentionSuggestions,
	CrewStartStrip,
	joiningMemberIds,
	toggleMemberMentionInText,
} from "./CrewStartStrip";
import "./crew-session.css";

type SendTo = "crew" | "agent";

const SEND_TO_KEY = "ao.crew.sendTo";

/** What is typed, kept outside React state so a keystroke redraws only the crew strip, not the whole start page. */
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
	/** Heading override when sending to Crew ("What should the crew build in <project>?"). */
	heading?: string;
	/** Centred crew face strip above the message box (Option B). */
	strip: ReactNode;
	/** Quiet hint line centred below the message box. */
	hint: ReactNode;
	/** Null until the project's crew has loaded, and where this project can't have one. */
	chip: ReactNode;
	/** Replaces the ignored one-agent TurnSettingsBar when sending to Crew. */
	settingsSummary?: ReactNode;
	/** Replaced by the strip; kept null for NewChatPage slot compatibility. */
	notice: ReactNode;
	/** `@` menu source listing crew members first (with faces, roles, and "already in"), then files. */
	mentions?: ComposerMentionSource;
	/** Given from the first render, so what is typed before the crew loads still counts. */
	onInput: (text: string) => void;
	/** Present while the send goes to the crew; forwards tagged mentions. */
	send?: (
		text: string,
		attachments?: unknown,
		clientMessageId?: string,
		excerpts?: unknown,
		files?: unknown,
		displayText?: string,
		mentions?: ComposerMention[],
	) => Promise<void>;
	/** Why files can't be attached, while the send goes to the crew: the composer holds the send and says so by the files. */
	attachmentsRefusal?: string;
}

function useCrewStartLive({
	projectId,
	hostId,
	report,
	composerRef,
}: {
	projectId: string;
	hostId?: string;
	report?: boolean;
	composerRef?: MutableRefObject<ChatComposerHandle | null>;
}): CrewStart | null {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const shellOn = shellEnabled();
	const possible = !report && !hostId;
	const enabled = useCrewJobsAvailable(projectId, possible) === true && possible;
	const members = useCrewMembers(projectId, enabled).data ?? [];
	const projectName = useQuery({
		...workspaceQueryOptions,
		enabled: possible,
		select: useCallback((workspaces: WorkspaceSummary[]) => workspaces.find((w) => w.id === projectId)?.name, [projectId]),
	}).data;
	const create = useCreateCrewJob(projectId);
	const [sendTo, setSendTo] = useState<SendTo>(() => (readCrewPref(SEND_TO_KEY) === "agent" ? "agent" : "crew"));
	const [typed] = useState(() => new TypedText(possible ? readChatSessionDraft(newChatDraftScope(hostId)).composer.text : ""));

	const ready = enabled && members.length > 0;
	const crew = ready && sendTo === "crew";

	const handleToggleMember = useCallback(
		(member: CrewMember) => {
			const next = toggleMemberMentionInText(typed.read(), member, members);
			typed.set(next.text);
			composerRef?.current?.setDraft(next.text, next.mentions);
		},
		[composerRef, members, typed],
	);

	const handleOpenMentionMenu = useCallback(() => {
		const current = typed.read();
		const nextText = !current ? "@" : /\s$/.test(current) ? `${current}@` : `${current} @`;
		const nextMentions = composerMentionsFromText(current, members);
		typed.set(nextText);
		composerRef?.current?.setDraft(nextText, nextMentions);
	}, [composerRef, members, typed]);

	const handleOpenCrewPage = useCallback(() => {
		if (shellOn) writeLastProjectTab(projectId, "crew");
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId } });
	}, [navigate, projectId, shellOn]);

	const mentionSource = useMemo<ComposerMentionSource | undefined>(() => {
		if (!crew) return undefined;
		return {
			onQuery: () => undefined,
			candidates: {
				people: members.map((m) => ({ userId: m.id, name: m.name, present: true, inSession: true })),
				teams: [],
			},
			customSuggestions: (query: string) => {
				const joining = joiningMemberIds(typed.read(), members).all;
				return crewStartMentionSuggestions(members, joining, query, {
					section: t("crew.panel.title", "Crew"),
					alreadyIn: t("crew.start.alreadyIn", "already in"),
					...(shellOn ? { captainDescription: t("crew.start.captainDescription") } : {}),
				});
			},
		};
	}, [crew, members, shellOn, t, typed]);

	if (report) return null;
	if (!possible && !shellOn) return null;
	const choose = (next: SendTo) => {
		setSendTo(next);
		writeCrewPref(SEND_TO_KEY, next);
	};

	const quickSession = isQuickSessionWorkspace(projectId);
	const heading = crew
		? projectName
			? t("crew.start.heading", { project: projectName, defaultValue: "What should the crew build in {{project}}?" })
			: t("crew.start.headingUnnamed", "What should the crew build?")
		: shellOn
			? quickSession
				? t("crew.start.newQuickSessionTitle")
				: t("crew.start.newSessionTitle")
			: undefined;

	return {
		heading,
		strip: crew ? (
			<CrewStartStripSlot
				members={members}
				typed={typed}
				readout={shellOn ? t("crew.start.readout") : undefined}
				onToggleMember={handleToggleMember}
				onOpenMentionMenu={handleOpenMentionMenu}
				onOpenCrewPage={handleOpenCrewPage}
			/>
		) : null,
		hint: crew ? (
			<p
				className="mt-1 text-center text-xs font-[450] text-[var(--shell-faint,var(--color-text-passive))]"
				data-testid="crew-start-hint"
			>
				{t(
					"crew.start.hint",
					"Tap a face or type @ to bring someone in. The Captain plans first; nothing is built before your yes.",
				)}
			</p>
		) : null,
		chip: !shellOn && ready ? <CrewSendToChip members={members} sendTo={sendTo} onChoose={choose} /> : null,
		settingsSummary: crew ? <CrewStartSettingsSummary members={members} onEditCrew={handleOpenCrewPage} /> : undefined,
		notice: shellOn ? (
			<CrewWhoWorksSwitch crewAvailable={ready} sendTo={ready ? sendTo : "agent"} onChoose={choose} />
		) : null,
		mentions: mentionSource,
		onInput: typed.set,
		send: crew
			? async (body, _attachments, _clientMessageId, _excerpts, _files, _displayText, chipMentions) => {
				const ids = [
					...new Set([
						...(chipMentions?.map((m) => m.id) ?? []),
						...mentionsIn(body, members),
					]),
				];
				const job = await create.mutateAsync(ids.length > 0 ? { text: body, mentions: ids } : body);
				await navigate({ to: "/projects/$projectId/crew", params: { projectId }, search: { job: job.id } });
			}
			: undefined,
		attachmentsRefusal: crew ? t("crew.room.noFiles") : undefined,
	};
}

function CrewStartStripSlot({
	members,
	typed,
	readout,
	onToggleMember,
	onOpenMentionMenu,
	onOpenCrewPage,
}: {
	members: readonly CrewMember[];
	typed: TypedText;
	readout?: string;
	onToggleMember: (member: CrewMember) => void;
	onOpenMentionMenu: () => void;
	onOpenCrewPage: () => void;
}) {
	const text = useSyncExternalStore(typed.subscribe, typed.read);
	return (
		<CrewStartStrip
			members={members}
			text={text}
			readout={readout}
			onToggleMember={onToggleMember}
			onOpenMentionMenu={onOpenMentionMenu}
			onOpenCrewPage={onOpenCrewPage}
		/>
	);
}

/** Visible "Who works: One agent | Crew" segmented switch rendered beside Project when the shell is enabled. */
export function CrewWhoWorksSwitch({
	crewAvailable,
	sendTo,
	onChoose,
}: {
	crewAvailable: boolean;
	sendTo: SendTo;
	onChoose: (next: SendTo) => void;
}) {
	const { t } = useTranslation();
	const effectiveSendTo: SendTo = crewAvailable ? sendTo : "agent";
	const crew = effectiveSendTo === "crew";

	return (
		<div
			className="bhq-who-works"
			data-testid="crew-who-works"
			data-crew-send-to={effectiveSendTo}
			data-crew-available={crewAvailable ? "true" : "false"}
		>
			<span className="bhq-who-works-label">{t("crew.start.whoWorks")}</span>
			<div role="group" aria-label={t("crew.start.whoWorks")} className="bhq-who-works-track">
				<button
					type="button"
					className="bhq-who-works-option"
					data-testid="crew-who-works-agent"
					data-active={!crew ? "true" : "false"}
					aria-pressed={!crew}
					onClick={() => onChoose("agent")}
				>
					<Bot className="size-icon-sm shrink-0" aria-hidden="true" />
					<span>{t("crew.start.oneAgent")}</span>
				</button>
				{crewAvailable ? (
					<button
						type="button"
						className="bhq-who-works-option"
						data-testid="crew-who-works-crew"
						data-active={crew ? "true" : "false"}
						aria-pressed={crew}
						onClick={() => onChoose("crew")}
					>
						<Users className="size-icon-sm shrink-0" aria-hidden="true" />
						<span>{t("crew.room.chip")}</span>
					</button>
				) : null}
			</div>
		</div>
	);
}

/** The start screen's next send goes to the crew (its Crew chip on). */
export function sendNextToCrew(): void {
	writeCrewPref(SEND_TO_KEY, "crew");
}

/** The start screen's crew pieces, or null where crews are off, the project is on another computer, or the page reports a problem. */
export const useCrewStart: typeof useCrewStartLive = whenCrew(useCrewStartLive, () => null);

/** The composer's settings with the Crew chip first; replaces the ignored single-agent picker with each member's settings while sending to Crew. */
export function withCrewChip(start: CrewStart | null, settings: ReactNode): ReactNode {
	if (start?.settingsSummary) {
		return <>{start.chip}{start.settingsSummary}</>;
	}
	return start?.chip ? <>{start.chip}{settings}</> : settings;
}

function CrewStartSettingsSummary({
	members,
	onEditCrew,
}: {
	members: readonly CrewMember[];
	onEditCrew: () => void;
}) {
	const { t } = useTranslation();
	const summaryTitle = members.map((m) => `${m.name}: ${formatCrewMemberConfig(m, t)}`).join("\n");
	const uniqueConfigs = [...new Set(members.map((m) => formatCrewMemberConfig(m, t)))];
	const summaryText =
		uniqueConfigs.length === 1
			? uniqueConfigs[0]
			: members.slice(0, 2).map((m) => `${m.name}: ${formatCrewMemberConfig(m, t)}`).join(" · ") +
				(members.length > 2 ? ` +${members.length - 2}` : "");
	return (
		<div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground" data-testid="crew-start-settings-summary" title={summaryTitle}>
			<span className="inline-flex items-center gap-1">
				{members.slice(0, 3).map((member) => (
					<CrewFace key={member.id} member={member} size="xs" />
				))}
			</span>
			<span className="min-w-0 truncate">{summaryText}</span>
			<Button type="button" size="xs" variant="ghost" data-testid="crew-start-edit-crew" onClick={onEditCrew}>
				{t("crew.start.editCrew", "Edit crew")}
			</Button>
		</div>
	);
}

function CrewSendToChip({ members, sendTo, onChoose }: { members: readonly CrewMember[]; sendTo: SendTo; onChoose: (next: SendTo) => void }) {
	const { t } = useTranslation();
	const crew = sendTo === "crew";
	const options: Array<{ value: SendTo; icon: ReactNode; title: string; hint: string }> = [
		{ value: "crew", icon: <CrewFaceStack members={members} ringClassName="ring-settings-menu" />, title: t("crew.room.chip"), hint: t("crew.start.crewHint") },
		{ value: "agent", icon: <Bot className="size-icon-md text-muted-foreground" />, title: t("crew.start.oneAgent"), hint: t("crew.start.oneAgentHint") },
	];
	return (
		<OptionMenu>
			<OptionMenuTrigger
				aria-label={t("crew.start.sendTo")}
				className={cn(
					TRIGGER_CLASS,
					"h-[26px] gap-1.5 rounded-md px-2.5 text-xs font-medium",
					crew ? "bg-[var(--shell-surface-raised,var(--accent))] text-foreground shadow-[inset_0_0_0_1px_var(--border)]" : "text-muted-foreground",
				)}
				data-crew-send-to={sendTo}
				data-testid="crew-start-chip"
				variant="ghost"
			>
				{crew ? <CrewFaceStack members={members} ringClassName="ring-surface" /> : <Bot className="size-icon-sm text-muted-foreground" aria-hidden="true" />}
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
