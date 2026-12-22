// Fork addition (Crew). Clean rendering for relayed crew room and handoff
// messages inside a member's live session: sender CrewFace, name, #sequence,
// optional collapsible live crew state, and clean markdown prose.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Bot, ChevronRight, Pencil } from "@/components/app-icons";
import { parseCrewRelayMessage, type ParsedCrewRelay } from "../../lib/crew/crew-relay-format";
import { cn } from "../../lib/utils";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { formatTime, QueuedNote } from "../chat/ChatTimelineItems";
import { Pressable } from "../ui/pressable";
import { CrewFace } from "./CrewFace";
import { useCrewLiveContext } from "./CrewLiveContext";

export function CrewRelayMessage({
	parsed,
	createdAt,
	queued = false,
}: {
	parsed: ParsedCrewRelay;
	createdAt: string;
	queued?: boolean;
}) {
	const { t } = useTranslation();
	const crewLive = useCrewLiveContext();
	const [showState, setShowState] = useState(false);

	const sender = crewLive?.members.find(
		(m) =>
			m.name.toLowerCase() === parsed.senderName.toLowerCase() ||
			m.id.toLowerCase() === parsed.senderName.toLowerCase(),
	);

	return (
		<div
			className="rounded-md border border-border bg-secondary px-3 py-2"
			data-testid="crew-relay-message"
			data-crew-relay-kind={parsed.kind}
			data-crew-relay-seq={parsed.sequence}
		>
			<div className="mb-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
				{sender ? (
					<CrewFace member={sender} size="xs" />
				) : (
					<Bot className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
				)}
				{sender && crewLive ? (
					<Pressable
						onClick={() => crewLive.onSelectMember(sender.id)}
						className="truncate text-control font-medium text-foreground hover:underline"
					>
						{sender.name}
					</Pressable>
				) : (
					<span className="truncate text-control font-medium text-foreground">{parsed.senderName}</span>
				)}
				<span className="shrink-0 font-mono text-caption text-passive">#{parsed.sequence}</span>
				{parsed.kind === "handoff" ? (
					<span className="inline-flex shrink-0 items-center gap-1 rounded-xs bg-background px-1.5 py-0.5 text-caption font-medium text-foreground">
						<Pencil className="size-icon-xs" aria-hidden="true" />
						<span>{t("crew.panel.editing")}</span>
					</span>
				) : null}
				<span className="ml-auto shrink-0 tabular-nums text-caption text-passive">
					{formatTime(createdAt)}
				</span>
			</div>

			{parsed.body ? (
				<ChatMarkdown text={parsed.body} safeOrigin className="text-sm leading-relaxed text-foreground" />
			) : null}

			{parsed.liveState ? (
				<div className="mt-1.5">
					<Pressable
						onClick={() => setShowState((open) => !open)}
						aria-expanded={showState}
						className="inline-flex items-center gap-1 text-caption text-passive hover:text-foreground"
					>
						<ChevronRight
							className={cn("size-icon-xs transition-transform", showState && "rotate-90")}
							aria-hidden="true"
						/>
						<span>{t("crew.relay.liveState", "Live crew state")}</span>
					</Pressable>
					{showState ? (
						<p className="mt-1 rounded-xs bg-background px-2 py-1 font-mono text-caption text-muted-foreground">
							{parsed.liveState}
						</p>
					) : null}
				</div>
			) : null}

			{queued ? (
				<div className="mt-1">
					<QueuedNote />
				</div>
			) : null}
		</div>
	);
}

export function CancelledCrewRelaysLine({
	items,
}: {
	items: ReadonlyArray<{ id: string; text: string; createdAt: string }>;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	return (
		<div className="py-1" data-testid="crew-cancelled-relays">
			<Pressable
				onClick={() => setOpen((v) => !v)}
				aria-expanded={open}
				className="inline-flex items-center gap-1 text-xs text-passive hover:text-foreground"
			>
				<ChevronRight className={cn("size-icon-xs transition-transform", open && "rotate-90")} aria-hidden="true" />
				<span>
					{t("crew.relay.cancelledCount", {
						count: items.length,
						defaultValue: "{{count}} cancelled crew messages",
					})}
				</span>
			</Pressable>
			{open ? (
				<div className="mt-1.5 flex flex-col gap-1.5 pl-4">
					{items.map((item) => {
						const parsed = parseCrewRelayMessage(item.text);
						if (!parsed) return null;
						return <CrewRelayMessage key={item.id} parsed={parsed} createdAt={item.createdAt} />;
					})}
				</div>
			) : null}
		</div>
	);
}
