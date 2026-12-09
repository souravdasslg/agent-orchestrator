// Fork addition (Crew). One-line 36px Studio activity feed across all project
// jobs (handoffs, task changes, plans, questions), newest on the right. Clicking
// an item selects its member or job.

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CrewRooms } from "../../hooks/useCrew";
import type { StudioSelection } from "../../lib/studio/studio-selection";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import { CrewFace } from "../crew/CrewFace";

export interface StudioFeedItem {
	id: string;
	jobId: string;
	memberId?: string;
	authorName?: string;
	text: string;
	createdAt: string;
}

export function buildStudioFeedItems(
	jobs: readonly CrewJob[],
	rooms: CrewRooms,
	members: readonly CrewMember[],
	youLabel: string,
): StudioFeedItem[] {
	const byId = new Map(members.map((m) => [m.id, m]));
	const collected: Array<StudioFeedItem & { ms: number }> = [];

	for (const job of jobs) {
		const msgs: readonly CrewRoomMessage[] = rooms.get(job.id) ?? [];
		for (const msg of msgs.slice(-6)) {
			const memberId = msg.author.kind === "member" ? msg.author.memberId : msg.handoff?.toId;
			const authorName =
				msg.author.kind === "member"
					? byId.get(msg.author.memberId)?.name
					: msg.author.kind === "user"
						? youLabel
						: undefined;
			const firstLine = msg.text.split("\n")[0].trim();
			if (!firstLine) continue;
			collected.push({
				id: msg.id,
				jobId: job.id,
				memberId,
				authorName,
				text: firstLine,
				createdAt: msg.createdAt,
				ms: Date.parse(msg.createdAt) || msg.sequence,
			});
		}
	}

	// Newest on the right, keep the most recent 6 events.
	collected.sort((a, b) => a.ms - b.ms);
	return collected.slice(-6);
}

export function StudioFeed({
	jobs,
	rooms,
	members,
	onSelect,
}: {
	jobs: readonly CrewJob[];
	rooms: CrewRooms;
	members: readonly CrewMember[];
	onSelect: (selection: StudioSelection) => void;
}) {
	const { t } = useTranslation();
	const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
	const items = useMemo(
		() => buildStudioFeedItems(jobs, rooms, members, t("studio.you", "You")),
		[jobs, rooms, members, t],
	);

	return (
		<div
			data-testid={items.length > 0 ? "studio-feed" : "studio-feed-empty"}
			aria-live="polite"
			className="flex h-[36px] shrink-0 items-center gap-[18px] overflow-x-auto border-t border-border bg-background px-3.5 text-[12px] text-muted-foreground whitespace-nowrap"
		>
			{items.map((item) => {
				const member = item.memberId ? byId.get(item.memberId) : undefined;
				return (
					<button
						key={item.id}
						type="button"
						data-studio-feed-item={item.id}
						onClick={() =>
							onSelect(
								item.memberId
									? { kind: "member", memberId: item.memberId, jobId: item.jobId }
									: { kind: "job", jobId: item.jobId },
							)
						}
						className="inline-flex shrink-0 items-center gap-1.5 rounded-[5px] px-1 py-0.5 text-left hover:bg-[var(--color-interactive-hover)] hover:text-foreground"
					>
						{member ? <CrewFace member={member} size="xs" /> : null}
						{item.authorName ? <strong className="font-medium text-[var(--shell-row-text)]">{item.authorName}</strong> : null}
						<span className="max-w-[260px] truncate">{item.text}</span>
					</button>
				);
			})}
		</div>
	);
}
