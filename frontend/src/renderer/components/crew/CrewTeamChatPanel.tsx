// Fork addition (Crew). The crew's room beside the live chat: what members say to each other, and a box to join in.
import { type FormEvent, memo, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, Check } from "@/components/app-icons";
import { membersById } from "../../lib/crew/crew-jobs";
import type { CrewMember, CrewRoomMessage } from "../../types/crew";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { UnsentMessageStrip } from "../chat/UnsentMessageStrip";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { Textarea } from "../ui/textarea";
import { CrewFace } from "./CrewFace";
import { CrewHandoffLine } from "./CrewHandoffLine";
import { CrewCornerTime } from "./CrewTime";
import { type CrewTeamChatView, useCrewTeamChat } from "./useCrewTeamChat";

/** How close to the end, in pixels, still counts as reading the newest message. */
const END_SLACK_PX = 48;

const TeamMessage = memo(function TeamMessage({ message, byId, onSelectMember }: {
	message: CrewRoomMessage;
	byId: ReadonlyMap<string, CrewMember>;
	onSelectMember?: (memberId: string) => void;
}) {
	const { t } = useTranslation();
	if (message.kind === "approval") {
		return (
			<div className="flex items-center gap-1.5 text-xs text-muted-foreground" data-crew-team-approval="">
				<Check className="size-icon-xs shrink-0 text-success" aria-hidden="true" />
				<span className="min-w-0 truncate">{t("crew.room.approved")}</span>
				<CrewCornerTime at={message.createdAt} />
			</div>
		);
	}
	if (message.author.kind === "system") {
		return (
			<div className="flex items-baseline gap-2 text-xs text-passive" data-crew-team-system="">
				<span className="min-w-0 flex-1">{message.text}</span>
				<CrewCornerTime at={message.createdAt} />
			</div>
		);
	}
	if (message.author.kind === "user") {
		return (
			<div className="flex flex-col items-end gap-1" data-crew-team-user="">
				<p className="max-w-full whitespace-pre-wrap break-words rounded-md bg-secondary px-2.5 py-1.5 text-control text-foreground">{message.text}</p>
				<CrewCornerTime at={message.createdAt} />
			</div>
		);
	}
	const author = byId.get(message.author.memberId);
	const name = author?.name ?? message.author.memberId;
	const handoffTo = message.handoff ? byId.get(message.handoff.toId) : undefined;
	return (
		<div className="flex min-w-0 flex-col gap-1" data-crew-team-author={message.author.memberId}>
			<div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
				{author ? <CrewFace member={author} size="xs" /> : null}
				{author && onSelectMember ? (
					<Pressable
						onClick={() => onSelectMember(author.id)}
						className="truncate rounded-xs text-control font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
					>
						{name}
					</Pressable>
				) : (
					<span className="truncate text-control font-medium text-foreground">{name}</span>
				)}
				<span className="shrink-0 font-mono text-caption text-passive">#{message.sequence}</span>
				<CrewCornerTime at={message.createdAt} />
			</div>
			<ChatMarkdown text={message.text} safeOrigin className="text-control leading-relaxed text-foreground" />
			{handoffTo ? <CrewHandoffLine from={name} to={handoffTo} /> : null}
		</div>
	);
});

const PAGE_SIZE = 60;

export function CrewTeamChatPanel({ jobId, messages, members, onSelectMember, onSent, view, closed = false, to }: {
	jobId: string;
	messages: readonly CrewRoomMessage[];
	members: readonly CrewMember[];
	onSelectMember?: (memberId: string) => void;
	onSent?: () => void;
	/** Where the last panel was left, so another tab or a redrawn Details column does not lose it. */
	view: RefObject<CrewTeamChatView>;
	closed?: boolean;
	/** Writes to this member alone, such as one with no chat of their own yet. */
	to?: CrewMember;
}) {
	const { t } = useTranslation();
	const chat = useCrewTeamChat(jobId, members, view, onSent, to);
	const byId = membersById(members);
	const [shown, setShown] = useState(PAGE_SIZE);
	const [counted, setCounted] = useState(messages.length);
	if (counted !== messages.length) {
		setCounted(messages.length);
		// Dropping the oldest message would move the text under someone reading back.
		if (counted > 0 && view.current.scrollTop !== undefined) setShown(shown + Math.max(0, messages.length - counted));
	}
	const listRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const heightBeforeOlder = useRef<number>(undefined);
	const recent = useMemo(() => messages.slice(-shown), [messages, shown]);
	const canSend = !closed && !chat.sending && chat.text.trim() !== "";

	useLayoutEffect(() => {
		const list = listRef.current;
		if (!list) return;
		if (heightBeforeOlder.current !== undefined) {
			list.scrollTop += list.scrollHeight - heightBeforeOlder.current;
			heightBeforeOlder.current = undefined;
			return;
		}
		list.scrollTop = view.current.scrollTop ?? list.scrollHeight;
	}, [messages.length, shown, view]);

	useLayoutEffect(() => {
		if (view.current.typing) inputRef.current?.focus();
	}, [view]);

	const submit = (event?: FormEvent) => {
		event?.preventDefault();
		if (!canSend) return;
		view.current.scrollTop = undefined;
		void chat.submit();
	};

	return (
		<div className="flex h-full min-h-0 flex-col" data-testid="crew-team-chat-panel">
			<div
				ref={listRef}
				className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
				data-testid="crew-team-chat-list"
				role="log"
				aria-live="polite"
				aria-label={to?.name ?? t("crew.teamChat.tab")}
				tabIndex={0}
				onScroll={({ currentTarget: list }) => {
					const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight <= END_SLACK_PX;
					view.current.scrollTop = atEnd ? undefined : list.scrollTop;
				}}
			>
				{messages.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">{to ? t("crew.session.memberNoMessages", { name: to.name }) : t("crew.teamChat.empty")}</p> : null}
				{recent.length < messages.length ? (
					<Button
						type="button"
						size="sm"
						variant="quiet"
						data-testid="crew-team-chat-older"
						onClick={() => {
							heightBeforeOlder.current = listRef.current?.scrollHeight;
							setShown(shown + PAGE_SIZE);
						}}
					>
						{t("plans.list.showOlder")}
					</Button>
				) : null}
				{recent.map((message) => (
					<TeamMessage key={message.id} message={message} byId={byId} onSelectMember={onSelectMember} />
				))}
			</div>

			<form onSubmit={submit} className="flex shrink-0 flex-col gap-1.5 border-t border-border p-2.5">
				{chat.error ? <p role="alert" className="text-caption text-destructive">{chat.error}</p> : null}
				{chat.discarded ? (
					<UnsentMessageStrip discarded onUndo={chat.undoDiscard} />
				) : chat.unsent ? (
					<UnsentMessageStrip
						text={chat.unsent.requestText}
						attachmentCount={0}
						sending={chat.sending}
						retryDisabled={chat.sending}
						onRetry={() => void chat.retry()}
						onDiscard={chat.discard}
					/>
				) : null}
				<div className="flex items-end gap-1.5">
					<Textarea
						ref={inputRef}
						value={chat.text}
						onChange={(event) => chat.setText(event.target.value)}
						onFocus={() => { view.current.typing = true; }}
						onBlur={() => { view.current.typing = false; }}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
								event.preventDefault();
								submit();
							}
						}}
						disabled={closed}
						placeholder={closed ? t("crew.teamChat.closed") : to ? t("crew.session.messageMemberPlaceholder", { name: to.name }) : t("crew.room.placeholder")}
						aria-label={to ? t("crew.session.messageMemberPlaceholder", { name: to.name }) : t("crew.teamChat.inputAria")}
						rows={2}
						size="compact"
						className="flex-1"
						data-testid="crew-team-chat-input"
					/>
					<Button type="submit" size="icon-sm" variant="primary" disabled={!canSend} aria-label={t("crew.plan.send")} data-testid="crew-team-chat-send">
						<ArrowUp className="size-icon-sm" aria-hidden="true" />
					</Button>
				</div>
			</form>
		</div>
	);
}
