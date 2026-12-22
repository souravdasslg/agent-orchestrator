// Fork addition (Crew). The crew's room as a chat, shown while no member's live session is.
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "@/components/app-icons";
import type { ComposerMention } from "../../lib/cloud-mentions";
import { crewMemberMessages, isOpenJob, membersById } from "../../lib/crew/crew-jobs";
import { cn } from "../../lib/utils";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import { ChatWorkspace } from "../chat/ChatWorkspace";
import { TRIGGER_CLASS } from "../chat/TurnSettingsBar";
import { CrewFace, CrewFaceStack } from "./CrewFace";
import { CrewHandoffLine } from "./CrewHandoffLine";
import { type CrewMessageDecorator, CrewMessageSlot } from "./CrewMessageSlot";
import { CrewTime } from "./CrewTime";
import { crewRoomChatId, crewRoomSnapshot } from "./crew-room-snapshot";

export function CrewRoomChat({ job, messages, members, onJob, selectedMember, shellOn, mentionSource, busy, dock, onSend }: {
	job: CrewJob;
	messages: readonly CrewRoomMessage[];
	members: readonly CrewMember[];
	onJob: readonly CrewMember[];
	selectedMember?: CrewMember;
	shellOn: boolean;
	mentionSource: ComposerMentionSource;
	busy: boolean;
	dock: ReactNode;
	onSend: (text: string, mentions: ComposerMention[] | undefined, clientMessageId: string) => Promise<void>;
}) {
	const { t } = useTranslation();
	const visibleMessages = useMemo(() => (selectedMember ? crewMemberMessages(messages, selectedMember.id) : messages), [messages, selectedMember]);
	const snapshot = useMemo(() => crewRoomSnapshot(job.id, job.title, visibleMessages, members), [job.id, job.title, members, visibleMessages]);
	const decorate = useMessageDecorator(messages, members, shellOn, job.plan?.steps.length ?? 0);
	const placeholder = selectedMember ? t("crew.session.messageMemberPlaceholder", { name: selectedMember.name }) : t("crew.room.placeholder");
	return (
		<CrewMessageSlot.Provider value={decorate}>
			<ChatWorkspace
				snapshot={snapshot}
				uiSessionId={crewRoomChatId(job.id, selectedMember?.id)}
				sessionRole="worker"
				sessionTitle={selectedMember ? selectedMember.name : job.title}
				hideHeader
				hideComposer={!isOpenJob(job)}
				welcomeHeading={selectedMember ? t("crew.session.memberNoMessages", { name: selectedMember.name }) : undefined}
				welcomePrompts={false}
				parkUnsentSends={false}
				busy={busy}
				onSend={(text, _attachments, clientMessageId = crypto.randomUUID(), _excerpts, _files, _display, mentions) => onSend(text, mentions, clientMessageId)}
				composerMentions={mentionSource}
				composerPlaceholder={placeholder}
				emptyComposerPlaceholder={placeholder}
				attachmentsRefusal={t("crew.room.noFiles")}
				connectorDock={dock}
				draftSettings={<CrewChip members={onJob} targetMember={selectedMember} />}
			/>
		</CrewMessageSlot.Provider>
	);
}

/** The composer's bottom-left chip: who the message goes to (the crew or one selected member). */
function CrewChip({ members, targetMember }: { members: readonly CrewMember[]; targetMember?: CrewMember }) {
	const { t } = useTranslation();
	return (
		<span
			className={cn("inline-flex items-center", TRIGGER_CLASS, "gap-1.5 px-2 text-foreground")}
			data-testid="crew-composer-chip"
			data-crew-target={targetMember?.id ?? "crew"}
		>
			{targetMember ? (
				<>
					<CrewFace member={targetMember} size="xs" />
					<span>{targetMember.name}</span>
				</>
			) : (
				<>
					<CrewFaceStack members={members} max={4} ringClassName="ring-surface" />
					<span>{t("crew.room.chip")}</span>
				</>
			)}
		</span>
	);
}

/**
 * Face and name above each member's message; under it, where editing was handed
 * over or that the user approved the plan it laid out.
 */
function useMessageDecorator(
	messages: readonly CrewRoomMessage[],
	members: readonly CrewMember[],
	shellOn: boolean,
	planStepCount: number,
): CrewMessageDecorator {
	const { t } = useTranslation();
	return useMemo(() => {
		const byId = membersById(members);
		const posts = new Map(messages.map((message) => [message.id, message]));
		// An approval is drawn under the plan it approved: the last plan before it.
		const approvals = new Map<string, CrewRoomMessage>();
		let plan: string | undefined;
		for (const message of messages) {
			if (message.kind === "plan") plan = message.id;
			else if (message.kind === "approval" && plan) approvals.set(plan, message);
		}
		return (messageId) => {
			const message = posts.get(messageId);
			if (!message || message.author.kind !== "member") return undefined;
			const author = byId.get(message.author.memberId);
			if (!author) return undefined;
			const handoffTo = message.handoff ? byId.get(message.handoff.toId) : undefined;
			const approval = approvals.get(messageId);
			const calledIn = author.role === "captain" && message.kind === "post" ? message.mentions.length : 0;
			return {
				header: (
					<p className="mb-1 mt-3 flex items-center gap-2 text-control text-muted-foreground" data-crew-author={author.id}>
						<CrewFace member={author} size="xs" />
						<span className="font-medium text-foreground">{author.name}</span>
						{calledIn > 0 ? <span>{t("crew.room.calledIn", { n: calledIn })}</span> : null}
						<CrewTime at={message.createdAt} />
					</p>
				),
				footer: handoffTo || approval ? (
					<div className="mt-1 flex flex-col gap-1.5" data-crew-footer="">
						{handoffTo ? <CrewHandoffLine from={author.name} to={handoffTo} /> : null}
						{approval ? (
							<p className="flex items-center gap-2 text-control text-muted-foreground" data-crew-approval="">
								<Check aria-hidden="true" className="size-icon-xs text-success" />
								{shellOn && planStepCount > 0
									? t("crew.session.approvedWithSteps", { count: planStepCount })
									: t("crew.room.approved")}
								<CrewTime at={approval.createdAt} />
							</p>
						) : null}
					</div>
				) : undefined,
			};
		};
	}, [members, messages, planStepCount, shellOn, t]);
}
