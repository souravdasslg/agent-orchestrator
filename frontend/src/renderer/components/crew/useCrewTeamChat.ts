// Fork addition (Crew). What the user types in Team chat, kept per job in the chat-draft store until the room has it.
import { type RefObject, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { usePostToCrewRoom } from "../../hooks/useCrew";
import { apiErrorCode, apiErrorMessage } from "../../lib/api-client";
import { useChatDraftTranslation } from "../../lib/chat-draft-messages";
import {
	beginChatComposerMutation,
	cancelChatComposerMutation,
	type ChatComposerDelivery,
	type ChatSessionDraft,
	clearAcceptedChatComposer,
	clearRejectedChatComposerDelivery,
	discardUnsentChatComposerDelivery,
	getChatComposerMutation,
	parkChatComposerDelivery,
	prepareChatComposerDelivery,
	readChatSessionDraft,
	restoreUnsentChatComposerDelivery,
	reviveUnsentChatComposerDelivery,
	subscribeChatDraftRuntime,
	writeChatComposerText,
} from "../../lib/chat-drafts";
import { SEND_REJECTION_CODES } from "../../lib/composer-send-failure";
import { addressedTo, mentionsIn } from "../../lib/crew/crew-match";
import { crewPostError } from "../../lib/crew/crew-room-route";
import type { CrewMember } from "../../types/crew";

const REFUSALS = new Set<string>(SEND_REJECTION_CODES);

/** What a panel that unmounts leaves for the next one, held by the crew session. */
export interface CrewTeamChatView {
	scrollTop?: number;
	typing?: boolean;
	error?: string;
}

function readTeamChat(scope: string): ChatSessionDraft {
	const draft = readChatSessionDraft(scope);
	const left = draft.composer.delivery;
	if (!left || getChatComposerMutation(scope).pending) return draft;
	return parkChatComposerDelivery(scope, left.clientMessageId).draft;
}

/** With `to`, everything written goes to that member, in a draft of its own. */
export function useCrewTeamChat(jobId: string, members: readonly CrewMember[], view: RefObject<CrewTeamChatView>, onSent?: () => void, to?: CrewMember) {
	const { t } = useTranslation();
	const translateDraft = useChatDraftTranslation();
	const scope = to ? `crew-team-chat:${jobId}:${to.id}` : `crew-team-chat:${jobId}`;
	const { mutateAsync: post } = usePostToCrewRoom(jobId);
	const [stored, setStored] = useState(() => readTeamChat(scope));
	const [error, showError] = useState(view.current.error);
	const [discarded, setDiscarded] = useState<ChatComposerDelivery>();
	const [firstTry, setFirstTry] = useState<string>();
	const mutation = useSyncExternalStore(
		useCallback((changed) => subscribeChatDraftRuntime(scope, changed), [scope]),
		() => getChatComposerMutation(scope),
	);
	useEffect(() => {
		setStored(readTeamChat(scope));
		showError(view.current.error); // Another tab's panel may have started the send that just failed.
	}, [mutation, scope, view]);

	const setError = (message?: string) => {
		view.current.error = message;
		showError(message);
	};
	const failed = (reason: unknown) => setError(t("crew.room.postError", { message: apiErrorMessage(crewPostError(reason, t)) }));

	const setText = (text: string) => {
		setDiscarded(undefined);
		setStored(writeChatComposerText(scope, text).draft);
	};

	/** Posts a stored delivery; a failure leaves it to be shown as unsent. */
	const deliver = async (delivery: ChatComposerDelivery, retry: boolean): Promise<boolean> => {
		const token = beginChatComposerMutation(scope);
		if (!token) return false;
		setError(undefined);
		try {
			const { requestText: text, clientMessageId } = delivery;
			await post({ text, mentions: mentionsIn(text, members), clientMessageId });
			clearAcceptedChatComposer(scope, delivery.revision);
			onSent?.();
			return true;
		} catch (reason) {
			// A refused retry says nothing about the first try, whose answer was lost.
			if (!retry && REFUSALS.has(apiErrorCode(reason) ?? "")) {
				clearRejectedChatComposerDelivery(scope, delivery.clientMessageId, delivery.revision);
			}
			failed(reason);
			return false;
		} finally {
			cancelChatComposerMutation(scope, token);
		}
	};

	const retry = async (): Promise<boolean> => {
		const unsent = readTeamChat(scope).unsent;
		if (!unsent) return true;
		return reviveUnsentChatComposerDelivery(scope, unsent.clientMessageId).ok && (await deliver(unsent, true));
	};

	const submit = async () => {
		if (getChatComposerMutation(scope).pending) return;
		setDiscarded(undefined);
		// The room gets the messages in the order they were written.
		if (!(await retry())) return;
		const composerText = readTeamChat(scope).composer.text;
		const requestText = composerText.trim();
		if (!requestText) return;
		const prepared = prepareChatComposerDelivery(scope, {
			kind: "send", optimistic: true, composerText, attachments: [], requestText: to ? addressedTo(to, requestText, members) : requestText, clientMessageId: crypto.randomUUID(),
		});
		if (!prepared.ok) return setError(translateDraft("chat.draft.prepareFailed"));
		setFirstTry(prepared.mutation.clientMessageId);
		await deliver(prepared.mutation, false);
	};

	const { text, delivery } = stored.composer;
	return {
		text,
		setText,
		sending: mutation.pending,
		/** The message no answer came back for, also while it is sent again. */
		unsent: stored.unsent ?? (delivery?.clientMessageId === firstTry ? undefined : delivery),
		error,
		submit,
		retry,
		discarded: Boolean(discarded),
		discard: () => {
			if (!stored.unsent) return;
			setDiscarded(stored.unsent);
			setError(undefined);
			setStored(discardUnsentChatComposerDelivery(scope, stored.unsent.clientMessageId).draft);
		},
		undoDiscard: () => {
			if (discarded) setStored(restoreUnsentChatComposerDelivery(scope, discarded).draft);
			setDiscarded(undefined);
		},
	};
}
