// Fork addition (Crew). Floating answer popover anchored under a waiting
// member's tag on the Studio floor: numbered options keyed 1-9, "Answer in
// chat", and "Send" wired to commands.resolveInput (live session) or the room.

import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConversation, useConversationCommands } from "../../hooks/useConversation";
import { usePostToCrewRoom, useSeatSession } from "../../hooks/useCrew";
import { mentionText } from "../../lib/cloud-mentions";
import { headTop } from "../../lib/studio/floor-throws";
import type { FloorLayout } from "../../lib/studio/floor-layout";
import { cn } from "../../lib/utils";
import { activeTurn, type ConversationActivity } from "../../types/conversation";
import type { CrewJob, CrewMember, CrewSeat } from "../../types/crew";
import { sessionIsActive } from "../../types/workspace";
import { latestPendingInteraction, providerLive } from "../chat/ChatWorkspace";
import { CrewFace } from "../crew/CrewFace";
import { ShellIcons } from "../shell/shell-icons";
import { FRAME } from "./floor/floor-stage";

export interface StudioAnswerPopoverProps {
	member: CrewMember;
	jobTitle: string;
	question: string;
	options: readonly string[];
	anchor: { x: number; y: number };
	bounds?: { width: number; height: number };
	busy?: boolean;
	onSubmit: (answer: string) => void;
	onAnswerInChat: () => void;
	onClose: () => void;
}

const POPOVER_WIDTH = 320;

export function StudioAnswerPopover({
	member,
	jobTitle,
	question,
	options,
	anchor,
	bounds,
	busy = false,
	onSubmit,
	onAnswerInChat,
}: StudioAnswerPopoverProps) {
	const { t } = useTranslation();
	const [selectedIdx, setSelectedIdx] = useState(0);
	const [customText, setCustomText] = useState("");

	// Keys 1-9 pick an option immediately when not typing in an input.
	useEffect(() => {
		if (options.length === 0) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
			const target = event.target as HTMLElement | null;
			if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
			const digit = Number.parseInt(event.key, 10);
			if (digit >= 1 && digit <= Math.min(9, options.length)) {
				event.preventDefault();
				onSubmit(options[digit - 1]);
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [options, onSubmit]);

	const maxW = bounds?.width ?? FRAME.width;
	const maxH = bounds?.height ?? FRAME.height;
	const left = Math.max(12, Math.min(maxW - POPOVER_WIDTH - 12, Math.round(anchor.x - 60)));
	const top = Math.max(12, Math.min(maxH - 220, Math.round(anchor.y + 26)));

	const handleSubmit = (event: FormEvent) => {
		event.preventDefault();
		if (busy) return;
		const text = customText.trim() || options[selectedIdx] || "";
		if (!text) return;
		onSubmit(text);
		setCustomText("");
	};

	return (
		<div
			role="dialog"
			aria-label={t("studio.answer.aria", { name: member.name, defaultValue: "Answer {{name}}" })}
			data-testid="studio-answer-popover"
			style={{ left, top, width: POPOVER_WIDTH }}
			onClick={(event) => event.stopPropagation()}
			className="studio-answer-popover pointer-events-auto absolute z-30 rounded-lg bg-[var(--shell-surface-raised,var(--popover))] p-3.5 shadow-2xl ring-1 ring-border"
		>
			<div className="flex items-center gap-[7px] text-xs text-muted-foreground">
				<CrewFace member={member} size="xs" />
				<span className="font-medium text-[var(--shell-row-text)]">
					{t("studio.answer.asks", { name: member.name, defaultValue: "{{name}} asks" })}
				</span>
				<span className="min-w-0 truncate">{`· ${jobTitle}`}</span>
			</div>

			<p className="mb-3 mt-2 text-sm font-medium leading-[1.45] text-foreground">{question}</p>

			<form onSubmit={handleSubmit}>
				{options.length > 0 ? (
					<div className="flex flex-col gap-1.5">
						{options.slice(0, 9).map((opt, idx) => (
							<button
								key={opt}
								type="button"
								disabled={busy}
								data-selected={idx === selectedIdx ? "true" : undefined}
								onClick={() => {
									setSelectedIdx(idx);
									onSubmit(opt);
								}}
								className={cn(
									"studio-answer-option flex h-8 w-full items-center gap-2 rounded-md bg-[var(--shell-card)] px-2.5 text-left text-control text-foreground transition-none hover:bg-accent",
									idx === selectedIdx && "ring-1 ring-[var(--shell-action-accent)]/60",
								)}
							>
								<span className="min-w-0 flex-1 truncate">{opt}</span>
								<kbd className="studio-cmd-key shell-tabular shrink-0 text-caption text-[var(--shell-faint)]">{idx + 1}</kbd>
							</button>
						))}
					</div>
				) : (
					<input
						value={customText}
						onChange={(e) => setCustomText(e.target.value)}
						placeholder={t("studio.panel.replyTo", { name: member.name, defaultValue: "Reply to {{name}}…" })}
						autoFocus
						className="studio-answer-input mb-2 h-8 w-full rounded-md bg-background px-2.5 text-control text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
					/>
				)}

				<div className="mt-2.5 flex items-center gap-2 text-xs text-[var(--shell-faint)]">
					<button
						type="button"
						onClick={onAnswerInChat}
						className="inline-flex items-center gap-1.5 hover:text-foreground"
					>
						<ShellIcons.MessageSquare size={13} />
						<span>{t("studio.answer.inChat", "Answer in chat")}</span>
					</button>
					<button
						type="submit"
						disabled={busy || (options.length === 0 && !customText.trim())}
						className="ml-auto inline-flex items-center gap-1 whitespace-nowrap font-medium text-[var(--shell-row-text)] hover:text-foreground disabled:opacity-50"
					>
						<ShellIcons.CornerDownLeft size={12} />
						<span>{t("studio.send", "Send")}</span>
					</button>
				</div>
			</form>
		</div>
	);
}

function extractPromptAndOptions(pending: ConversationActivity | undefined): {
	question?: string;
	fieldKey: string;
	options: string[];
} {
	if (!pending) return { fieldKey: "answer", options: [] };
	const schema = pending.detail?.schema as
		| { title?: string; properties?: Record<string, { title?: string; description?: string; enum?: unknown[]; oneOf?: Array<{ const?: unknown; title?: string }> }> }
		| undefined;
	const entries = schema?.properties ? Object.entries(schema.properties) : [];
	const [fieldKey, firstProp] = entries[0] ?? ["answer", undefined];
	const options: string[] = [];
	if (firstProp?.oneOf) {
		for (const item of firstProp.oneOf) {
			const label = typeof item.title === "string" ? item.title : typeof item.const === "string" ? item.const : "";
			if (label) options.push(label);
		}
	} else if (firstProp?.enum) {
		for (const item of firstProp.enum) {
			if (typeof item === "string" && item) options.push(item);
		}
	}
	const question = pending.detail?.message ?? schema?.title ?? pending.summary ?? firstProp?.description ?? firstProp?.title;
	return { question, fieldKey, options };
}

/** Connects StudioAnswerPopover to a live seat session's pending user input, falling back to the room. */
export function LiveStudioAnswerPopover({
	projectId,
	member,
	job,
	seat,
	layout,
	fit = 1,
	stageWidth = FRAME.width,
	stageHeight = FRAME.height,
	onAnswerInChat,
	onClose,
}: {
	projectId: string;
	member: CrewMember;
	job: CrewJob;
	seat?: CrewSeat;
	layout: FloorLayout;
	fit?: number;
	stageWidth?: number;
	stageHeight?: number;
	onAnswerInChat: () => void;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const seatSession = useSeatSession(seat, projectId);
	const conversation = useConversation(seatSession?.id, seatSession?.hostId);
	const snap = conversation.snapshot;
	const currentTurn = snap ? activeTurn(snap) : undefined;
	const commands = useConversationCommands(
		seatSession?.id ?? "",
		seatSession?.hostId,
		seatSession ? !sessionIsActive(seatSession) : true,
		Boolean(currentTurn),
		currentTurn?.id,
	);
	const post = usePostToCrewRoom(job.id);

	const spot = layout.people.find((p) => p.memberId === member.id);
	const [bx, by] = spot ? headTop(spot.at, spot.pose) : [748, 354];
	const ax = Math.round(bx * fit);
	const ay = Math.round(by * fit);

	const pending = snap ? latestPendingInteraction(snap.items ?? [], "user_input", currentTurn, providerLive(snap)) : undefined;
	const extracted = extractPromptAndOptions(pending);
	const question =
		extracted.question ||
		seat?.doing ||
		t("studio.answer.defaultQuestion", { name: member.name, defaultValue: "{{name}} is waiting for your input." });

	const handleSubmit = (answer: string) => {
		if (seatSession && pending?.requestId) {
			void commands.resolveInput(pending.requestId, "accept", { [extracted.fieldKey]: answer }).finally(onClose);
			return;
		}
		post.mutate(
			{ text: `${mentionText(member)} ${answer}`, mentions: [member.id] },
			{ onSuccess: onClose },
		);
	};

	return (
		<StudioAnswerPopover
			member={member}
			jobTitle={job.title}
			question={question}
			options={extracted.options}
			anchor={{ x: ax, y: ay }}
			bounds={{ width: stageWidth, height: stageHeight }}
			busy={post.isPending}
			onSubmit={handleSubmit}
			onAnswerInChat={onAnswerInChat}
			onClose={onClose}
		/>
	);
}
