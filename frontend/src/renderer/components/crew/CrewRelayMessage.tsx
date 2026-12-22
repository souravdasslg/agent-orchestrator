// Fork addition (Crew). Room messages, handoffs and notices as they arrive in a member's own chat.
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bot, ChevronRight, MessageSquare, Pencil, UserRound } from "@/components/app-icons";
import { type CrewRelay, type CrewRelayPart, crewRelaysOf } from "../../lib/crew/crew-relay-format";
import { cn } from "../../lib/utils";
import type { ConversationItem } from "../../types/conversation";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { formatTime } from "../chat/ChatTimelineItems";
import { Badge } from "../ui/badge";
import { Pressable } from "../ui/pressable";
import { CrewFace } from "./CrewFace";
import { useCrewLiveContext } from "./CrewLiveContext";
import { CORNER_TIME_CLASS } from "./CrewTime";

/** The daemon's name for the person using the app. */
const USER_SENDER = "User";
const CARD_CLASS = "rounded-md border border-border bg-secondary px-3 py-2";
const FOCUS_CLASS = "rounded-xs focus-visible:ring-2 focus-visible:ring-ring";

function RelayCard({ relay, createdAt, fromMember }: { relay: CrewRelay; createdAt: string; fromMember: boolean }) {
	const { t } = useTranslation();
	const crewLive = useCrewLiveContext();
	const [showState, setShowState] = useState(false);
	const fromUser = relay.senderName === USER_SENDER && !fromMember;
	const senderName = relay.senderName.toLowerCase();
	const sender = fromUser ? undefined : crewLive?.members.find((member) => member.name.toLowerCase() === senderName || member.id.toLowerCase() === senderName);
	const Icon = fromUser ? UserRound : Bot;

	return (
		<div className={CARD_CLASS} data-testid="crew-relay-message" data-crew-relay-kind={relay.kind} data-crew-relay-seq={relay.sequence}>
			<div className="mb-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
				{sender ? <CrewFace member={sender} size="xs" /> : <Icon className="size-icon-sm shrink-0" aria-hidden="true" />}
				{sender && crewLive ? (
					<Pressable
						onClick={() => crewLive.onSelectMember(sender.id)}
						className={cn("truncate text-control font-medium text-foreground hover:underline", FOCUS_CLASS)}
					>
						{sender.name}
					</Pressable>
				) : (
					<span className="truncate text-control font-medium text-foreground">{fromUser ? t("crew.manage.sourceYou") : relay.senderName}</span>
				)}
				<span className="shrink-0 font-mono text-caption text-passive">#{relay.sequence}</span>
				{relay.kind === "handoff" ? (
					<Badge variant="outline">
						<Pencil aria-hidden="true" />
						<span>{t("crew.panel.editing")}</span>
					</Badge>
				) : null}
				<span className={CORNER_TIME_CLASS}>{formatTime(createdAt)}</span>
			</div>
			{relay.body ? <ChatMarkdown text={relay.body} safeOrigin className="text-sm leading-relaxed text-foreground" /> : null}
			{relay.liveState ? (
				<div className="mt-1.5">
					<Pressable
						onClick={() => setShowState((open) => !open)}
						aria-expanded={showState}
						className={cn("inline-flex items-center gap-1 text-caption text-passive hover:text-foreground", FOCUS_CLASS)}
					>
						<ChevronRight className={cn("size-icon-xs transition-transform", showState && "rotate-90")} aria-hidden="true" />
						<span>{t("crew.relay.liveState")}</span>
					</Pressable>
					{showState ? (
						<p className="mt-1 rounded-xs bg-background px-2 py-1 font-mono text-caption text-muted-foreground">{relay.liveState}</p>
					) : null}
				</div>
			) : null}
		</div>
	);
}

/** One turn's crew messages, a card each. `queuedNote` follows them while the turn waits. */
export function CrewRelayMessages({ parts, createdAt, senderSessionId, queuedNote }: {
	parts: readonly CrewRelayPart[];
	createdAt: string;
	/** The member's session that sent the last message; the ones joined before it waited in the queue. */
	senderSessionId?: string;
	queuedNote?: ReactNode;
}) {
	const { t } = useTranslation();
	return (
		<div className="flex flex-col gap-1.5">
			{parts.map((part, index) => {
				if (part.kind === "notice") {
					return (
						<p key={index} className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="crew-relay-notice">
							<MessageSquare className="size-icon-xs shrink-0" aria-hidden="true" />
							<span>{t("crew.relay.newMessages", { count: part.count })}</span>
							<span className="font-mono text-caption text-passive">{part.first === part.last ? `#${part.last}` : `#${part.first}–#${part.last}`}</span>
							<span className={CORNER_TIME_CLASS}>{formatTime(createdAt)}</span>
						</p>
					);
				}
				if (part.kind === "text") {
					return (
						<div key={index} className={CARD_CLASS} data-testid="crew-relay-text">
							<ChatMarkdown text={part.body} safeOrigin className="text-sm leading-relaxed text-foreground" />
						</div>
					);
				}
				return <RelayCard key={index} relay={part} createdAt={createdAt} fromMember={Boolean(senderSessionId) && index === parts.length - 1} />;
			})}
			{queuedNote}
		</div>
	);
}

export function senderSessionOf(item: ConversationItem): string | undefined {
	return item.kind === "message" ? item.senderSessionId : item.detail?.senderSessionId;
}

/** A run of crew messages that never ran, closed until asked for. */
export function CancelledCrewRelaysLine({ items, open, onOpenChange }: { items: readonly ConversationItem[]; open: boolean; onOpenChange: (open: boolean) => void }) {
	const { t } = useTranslation();
	const relays = items.map((item) => ({ item, parts: crewRelaysOf(item) ?? [] }));
	return (
		<div className="py-1" data-testid="crew-cancelled-relays">
			<Pressable
				onClick={() => onOpenChange(!open)}
				aria-expanded={open}
				className={cn("inline-flex items-center gap-1 text-xs text-passive hover:text-foreground", FOCUS_CLASS)}
			>
				<ChevronRight className={cn("size-icon-xs transition-transform", open && "rotate-90")} aria-hidden="true" />
				<span>{t("crew.relay.cancelledCount", { count: relays.reduce((total, { parts }) => total + parts.length, 0) })}</span>
			</Pressable>
			{open ? (
				<div className="mt-1.5 flex flex-col gap-1.5 pl-4">
					{relays.map(({ item, parts }) => (
						<div key={item.id} data-chat-focus-id={item.id}>
							<CrewRelayMessages parts={parts} createdAt={item.createdAt} senderSessionId={senderSessionOf(item)} />
						</div>
					))}
				</div>
			) : null}
		</div>
	);
}
