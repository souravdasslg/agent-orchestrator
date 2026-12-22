// Fork addition (Crew). Team conversation side panel beside the live chat so
// cross-agent room traffic stays visible without touching the live transcript.
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, Check, Pencil } from "@/components/app-icons";
import { mentionsIn } from "../../lib/crew/crew-match";
import { formatTimeCompact } from "../../lib/format-time";
import type { CrewMember, CrewRoomMessage } from "../../types/crew";
import { useNow } from "../approvals/ApprovalPrompt";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { Button } from "../ui/button";
import { Pressable } from "../ui/pressable";
import { Textarea } from "../ui/textarea";
import { CrewFace } from "./CrewFace";

function TeamChatTime({ at }: { at: string }) {
	const now = useNow(60_000);
	return (
		<time className="shrink-0 text-caption tabular-nums text-passive" dateTime={at}>
			{formatTimeCompact(at, { now })}
		</time>
	);
}

export function CrewTeamChatPanel({
	messages,
	members,
	onSelectMember,
	onPost,
	posting = false,
	postError,
}: {
	messages: readonly CrewRoomMessage[];
	members: readonly CrewMember[];
	onSelectMember?: (memberId: string) => void;
	onPost: (text: string, mentions: string[]) => Promise<unknown>;
	posting?: boolean;
	postError?: string;
}) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState("");
	const listRef = useRef<HTMLDivElement>(null);
	const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

	useEffect(() => {
		const el = listRef.current;
		if (!el) return;
		el.scrollTop = el.scrollHeight;
	}, [messages.length]);

	const handleSubmit = async (event?: FormEvent) => {
		event?.preventDefault();
		const trimmed = draft.trim();
		if (!trimmed || posting) return;
		const resolvedMentions = mentionsIn(trimmed, members);
		setDraft("");
		try {
			await onPost(trimmed, resolvedMentions);
		} catch {
			setDraft(trimmed);
		}
	};

	return (
		<div className="flex h-full min-h-0 flex-col" data-testid="crew-team-chat-panel">
			<div ref={listRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
				{messages.length === 0 ? (
					<p className="py-6 text-center text-xs text-muted-foreground">
						{t("crew.teamChat.empty", "Team conversation appears here.")}
					</p>
				) : (
					messages.map((msg) => {
						if (msg.kind === "approval") {
							return (
								<div
									key={msg.id}
									className="flex items-center gap-1.5 text-xs text-muted-foreground"
									data-crew-team-approval=""
								>
									<Check className="size-icon-xs shrink-0 text-success" aria-hidden="true" />
									<span className="min-w-0 flex-1 truncate">{msg.text}</span>
									<TeamChatTime at={msg.createdAt} />
								</div>
							);
						}
						if (msg.author.kind === "system") {
							return (
								<div
									key={msg.id}
									className="flex items-baseline justify-between gap-2 text-xs text-passive"
									data-crew-team-system=""
								>
									<span className="min-w-0 flex-1">{msg.text}</span>
									<TeamChatTime at={msg.createdAt} />
								</div>
							);
						}
						if (msg.author.kind === "user") {
							return (
								<div
									key={msg.id}
									className="flex flex-col items-end gap-1"
									data-crew-team-user=""
								>
									<div className="max-w-full rounded-md bg-secondary px-2.5 py-1.5 text-control text-foreground">
										<p className="whitespace-pre-wrap break-words">{msg.text}</p>
									</div>
									<TeamChatTime at={msg.createdAt} />
								</div>
							);
						}
						const author = byId.get(msg.author.memberId);
						const handoffTo = msg.handoff ? byId.get(msg.handoff.toId) : undefined;
						return (
							<div
								key={msg.id}
								className="flex min-w-0 flex-col gap-1"
								data-crew-team-author={author?.id ?? msg.author.memberId}
							>
								<div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
									{author ? <CrewFace member={author} size="xs" /> : null}
									{author && onSelectMember ? (
										<Pressable
											onClick={() => onSelectMember(author.id)}
											className="truncate text-control font-medium text-foreground hover:underline"
										>
											{author.name}
										</Pressable>
									) : (
										<span className="truncate text-control font-medium text-foreground">
											{author?.name ?? msg.author.memberId}
										</span>
									)}
									<span className="shrink-0 font-mono text-caption text-passive">#{msg.sequence}</span>
									<span className="ml-auto">
										<TeamChatTime at={msg.createdAt} />
									</span>
								</div>
								<div className="min-w-0 text-control text-foreground">
									<ChatMarkdown text={msg.text} safeOrigin className="text-control leading-relaxed" />
								</div>
								{handoffTo ? (
									<p className="flex items-center gap-1.5 text-caption text-muted-foreground">
										<Pencil className="size-icon-xs shrink-0 text-primary" aria-hidden="true" />
										<span>{t("crew.session.handedOverTo", { from: author?.name ?? msg.author.memberId })}</span>
										<CrewFace member={handoffTo} size="xs" />
										<span className="font-medium text-foreground">{handoffTo.name}</span>
									</p>
								) : null}
							</div>
						);
					})
				)}
			</div>

			<form
				onSubmit={(e) => void handleSubmit(e)}
				className="flex shrink-0 flex-col gap-1.5 border-t border-border p-2.5"
			>
				{postError ? (
					<p role="alert" className="text-caption text-destructive">
						{postError}
					</p>
				) : null}
				<div className="flex items-end gap-1.5">
					<Textarea
						value={draft}
						onChange={(e) => setDraft(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
								e.preventDefault();
								void handleSubmit();
							}
						}}
						placeholder={t("crew.room.placeholder")}
						aria-label={t("crew.teamChat.inputAria", "Message the crew team")}
						rows={2}
						className="min-h-14 flex-1 resize-none text-control"
						data-testid="crew-team-chat-input"
					/>
					<Button
						type="submit"
						size="icon-sm"
						variant="primary"
						disabled={posting || !draft.trim()}
						aria-label={t("common.send", "Send")}
						data-testid="crew-team-chat-send"
					>
						<ArrowUp className="size-icon-sm" aria-hidden="true" />
					</Button>
				</div>
			</form>
		</div>
	);
}
