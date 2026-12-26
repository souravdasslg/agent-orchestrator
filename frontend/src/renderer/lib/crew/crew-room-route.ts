// Fork addition (Crew). Which messages typed in the open member's chat are for the crew room, and why the room refused one.
import type { TFunction } from "i18next";
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { parseArtifactCommentMessage } from "../../../shared/artifact-comment-batch";
import { stagedAttachmentParts } from "../../components/chat/messageAttachments";
import type { CrewMember } from "../../types/crew";
import { apiErrorCode } from "../api-client";
import type { ComposerMention } from "../cloud-mentions";
import { sendRejectionCode } from "../composer-send-failure";
import { mentionsEveryone, mentionsIn } from "./crew-match";

/** The daemon's MaxCrewRoomMessageLength. */
const MAX_ROOM_MESSAGE_LENGTH = 10_000;

export interface CrewRouteOptions {
	/** The message carries attachments, excerpts or file references, which the room cannot take. */
	hasFiles?: boolean;
	steering?: boolean;
}

export function carriesFiles(text: string, options: CrewRouteOptions = {}): boolean {
	return Boolean(options.hasFiles) || stagedAttachmentParts(text).attachments.length > 0;
}

/** The members a message calls in the room, empty for the whole crew; undefined leaves it to the open member. */
export function crewRoomMentions(
	text: string,
	mentions: readonly ComposerMention[] | undefined,
	members: readonly CrewMember[],
	openMemberId: string | undefined,
	options: CrewRouteOptions = {},
): string[] | undefined {
	const typed = parseArtifactCommentMessage(text)?.message ?? text;
	if (typed.startsWith("/")) return undefined;
	const ids = [...new Set([...(mentions ?? []).map((mention) => mention.id), ...mentionsIn(typed, members)])];
	const everyone = mentionsEveryone(typed);
	if (ids.length === 0 && !everyone) return undefined;
	const onlyOpen = !everyone && ids.every((id) => id === openMemberId);
	return onlyOpen && (options.steering || carriesFiles(text, options)) ? undefined : ids;
}

/** The room turned the post down before storing it, so nothing was sent. */
export function isRefusedPost(error: unknown): boolean {
	return sendRejectionCode(apiErrorCode(error)) !== "SEND_REJECTED";
}

export function crewPostError(error: unknown, t: TFunction): unknown {
	const code = apiErrorCode(error);
	if (code === "CREW_JOB_CLOSED") return new AoError(code, t("crew.teamChat.closed"));
	if (code === "CREW_MESSAGE_TOO_LONG") return new AoError(code, t("crew.room.tooLong", { max: MAX_ROOM_MESSAGE_LENGTH }));
	return error;
}
