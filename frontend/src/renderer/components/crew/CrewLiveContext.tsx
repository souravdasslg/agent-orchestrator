// Fork addition (Crew). What a member's SessionView needs from the crew session around it.
import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { apiErrorCode, apiErrorMessage } from "../../lib/api-client";
import { handOffComposerDraft } from "../../lib/chat-context-bus";
import { clearRejectedChatComposerDelivery, getChatComposerMutation, readChatSessionDraft, subscribeChatDraftRuntime, writeChatComposerText } from "../../lib/chat-drafts";
import type { ComposerMention } from "../../lib/cloud-mentions";
import { SEND_REJECTION_CODES } from "../../lib/composer-send-failure";
import { carriesFiles, crewPostError, crewRoomMentions, type CrewRouteOptions } from "../../lib/crew/crew-room-route";
import type { ConversationItem } from "../../types/conversation";
import type { CrewMember } from "../../types/crew";
import type { ComposerMentionSource } from "../chat/ChatComposer";
import type { ChatWorkspaceProps } from "../chat/ChatWorkspace";

type Steer = NonNullable<ChatWorkspaceProps["onSteer"]>;
type Edit = NonNullable<ChatWorkspaceProps["onEditMessage"]>;

export interface CrewComposerRoute {
	isForCrew: (text: string, mentions?: readonly ComposerMention[], options?: CrewRouteOptions) => boolean;
	/** Posts a message that is for the crew room; false leaves it to the open session. */
	onCrewSend: (text: string, mentions: readonly ComposerMention[] | undefined, clientMessageId: string | undefined, options?: CrewRouteOptions) => Promise<boolean>;
	/** Throws when an edit would call in someone a message already queued for the open member cannot reach. */
	checkQueuedEdit: (text: string, before?: string) => void;
	/** Why an edit of a sent message is refused: it would call in someone the edit cannot reach. */
	sentEditRefusal: (text: string, before?: string) => string | undefined;
}

export interface CrewLiveContextValue extends CrewComposerRoute {
	members: readonly CrewMember[];
	onSelectMember: (memberId: string) => void;
	crewMentions: ComposerMentionSource;
	onOpenFiles: () => void;
	/** Where the crew's Details panel shows the open member's Browser; null while that tab is not on screen. */
	browserSlot: HTMLElement | null;
	onShowBrowser: (show: boolean) => void;
}

/** Present only when the session is hosted inside CrewRoom. */
export const CrewLiveContext = createContext<CrewLiveContextValue | null>(null);

export function useCrewLiveContext(): CrewLiveContextValue | null {
	return useContext(CrewLiveContext);
}

/** Apart from CrewLiveContext, so a new banner does not redraw every relayed message. */
export const CrewDockContext = createContext<{ dock: ReactNode; onDrawn: (drawn: boolean) => void } | null>(null);

/** Draws the crew's dock above the composer; while no composer draws it, CrewRoom does. */
export function CrewDockSlot() {
	const slot = useContext(CrewDockContext);
	const onDrawn = slot?.onDrawn;
	useLayoutEffect(() => {
		onDrawn?.(true);
		return () => onDrawn?.(false);
	}, [onDrawn]);
	return slot?.dock ?? null;
}

/** Moves what was typed to a member before it had a session into its live chat. Drawn before that chat, whose composer takes it. */
export function CrewDraftMove({ from, toSessionId }: { from: string; toSessionId: string }) {
	const { pending } = useSyncExternalStore(
		useCallback((changed) => subscribeChatDraftRuntime(from, changed), [from]),
		() => getChatComposerMutation(from),
	);
	useLayoutEffect(() => {
		if (pending) return; // A send still on its way clears or keeps the draft itself.
		const { delivery } = readChatSessionDraft(from).composer;
		if (delivery) clearRejectedChatComposerDelivery(from, delivery.clientMessageId, delivery.revision);
		const { text } = readChatSessionDraft(from).composer;
		if (!text.trim()) return;
		handOffComposerDraft(toSessionId, { text, send: false });
		writeChatComposerText(from, "");
	}, [from, pending, toSessionId]);
	return null;
}

/** Routes what is typed in the open member's chat: to the room under the composer's own message id, or to the member. */
export function useCrewComposerRoute(
	members: readonly CrewMember[],
	openMember: CrewMember | undefined,
	post: (input: { text: string; mentions: readonly string[]; clientMessageId: string }) => Promise<unknown>,
): CrewComposerRoute {
	const { t } = useTranslation();
	return useMemo(() => {
		const mentionsFor = (text: string, mentions?: readonly ComposerMention[], options?: CrewRouteOptions) =>
			crewRoomMentions(text, mentions, members, openMember?.id, options);
		const isForCrew: CrewComposerRoute["isForCrew"] = (...message) => mentionsFor(...message) !== undefined;
		const callsInOthers = (text: string, before = "") => isForCrew(text, undefined, { steering: true }) && !isForCrew(before, undefined, { steering: true });
		return {
			isForCrew,
			onCrewSend: async (text, mentions, clientMessageId = crypto.randomUUID(), options) => {
				const called = mentionsFor(text, mentions, options);
				if (!called) return false;
				if (carriesFiles(text, options)) throw new AoError("CREW_ROOM_NO_FILES", t("crew.room.noFiles"));
				try {
					await post({ text, mentions: called, clientMessageId });
				} catch (error) {
					throw crewPostError(error, t);
				}
				return true;
			},
			checkQueuedEdit: (text, before) => {
				if (callsInOthers(text, before)) throw new AoError("CREW_QUEUED_EDIT", t("crew.room.queuedEdit", { name: openMember?.name ?? "" }));
			},
			sentEditRefusal: (text, before) => (callsInOthers(text, before) ? t("crew.room.sentEdit", { name: openMember?.name ?? "" }) : undefined),
		};
	}, [members, openMember, post, t]);
}

/** Steering that names another member goes to the crew room, not into the open member's turn. */
export function useCrewSteer(steer: Steer): Steer {
	const onCrewSend = useCrewLiveContext()?.onCrewSend;
	return useMemo<Steer>(() => {
		if (!onCrewSend) return steer;
		return async (text, attachments, clientMessageId, recoverOnly, mentions) => {
			try {
				if (await onCrewSend(text, mentions, clientMessageId, { hasFiles: Boolean(attachments?.length), steering: true })) return { status: "accepted" };
			} catch (error) {
				const refused = (SEND_REJECTION_CODES as readonly string[]).includes(apiErrorCode(error) ?? "");
				// A refused retry says nothing about the first try, whose answer was lost.
				if (recoverOnly || !refused) throw error;
				return { status: "not-accepted", reason: apiErrorMessage(error) };
			}
			return steer(text, attachments, clientMessageId, recoverOnly, mentions);
		};
	}, [onCrewSend, steer]);
}

/** Refuses an edit of a sent message that names another member, since only the open member would get it. */
export function useCrewEdit(edit: Edit, items: readonly ConversationItem[] | undefined): Edit {
	const refusal = useCrewLiveContext()?.sentEditRefusal;
	return useCallback<Edit>((turnId, text, clientMessageId) => {
		const before = items?.find((item) => item.kind === "message" && item.role === "user" && item.turnId === turnId);
		const reason = refusal?.(text, before?.kind === "message" ? before.text : undefined);
		return reason ? { status: "not-accepted", reason } : edit(turnId, text, clientMessageId);
	}, [edit, items, refusal]);
}
