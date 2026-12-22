// Fork addition (Crew). Option B start screen crew strip (polish-start-strip.html)
// and @crew menu suggestion builder (polish-start-at.html).
import { useTranslation } from "react-i18next";
import { Plus } from "@/components/app-icons";
import { continuesMentionName, type ComposerMention } from "../../lib/cloud-mentions";
import { membersById } from "../../lib/crew/crew-jobs";
import { callsFor, mentionsIn } from "../../lib/crew/crew-match";
import { cn } from "../../lib/utils";
import type { CrewMember } from "../../types/crew";
import type { Suggestion } from "../chat/composerSuggest";
import { CrewFace } from "./CrewFace";
import "./crew.css";
import "./crew-session.css";

const MAX_VISIBLE_IN_STRIP = 8;
const VISIBLE_WITH_OVERFLOW = 7;

export function isAlwaysInCrew(member: Pick<CrewMember, "id" | "role">): boolean {
	return member.role === "captain" || member.id === "pm";
}

/** One-word role label under each member in the start strip. */
export function shortRoleForMember(
	member: Pick<CrewMember, "id" | "role" | "description">,
	t: (key: string, defaultValue: string) => string,
): string {
	switch (member.id) {
		case "captain":
			return t("crew.start.role.captain", "leads");
		case "pm":
			return t("crew.start.role.pm", "brief");
		case "designer":
			return t("crew.start.role.designer", "designs");
		case "builder":
			return t("crew.start.role.builder", "builds");
		case "qa":
			return t("crew.start.role.qa", "tests");
		case "reviewer":
			return t("crew.start.role.reviewer", "reviews");
		default: {
			const word = member.description.trim().split(/\s+/)[0]?.replace(/[^a-zA-Z0-9\p{L}-]/gu, "") ?? "";
			return word ? word.toLowerCase() : t("crew.start.role.member", "member");
		}
	}
}

/** Orders crew members with Captain and PM first (as on polish-start-strip.html). */
export function orderedStripMembers(members: readonly CrewMember[]): CrewMember[] {
	const leads: CrewMember[] = [];
	const rest: CrewMember[] = [];
	for (const member of members) {
		if (member.role === "captain") leads.unshift(member);
		else if (member.id === "pm") leads.push(member);
		else rest.push(member);
	}
	return [...leads, ...rest];
}

/** Computes which member ids are currently joining (always-in leads, explicit @mentions, and hint matches). */
export function joiningMemberIds(text: string, members: readonly CrewMember[]): {
	leads: Set<string>;
	tagged: Set<string>;
	hinted: Set<string>;
	all: Set<string>;
} {
	const leads = new Set<string>();
	for (const member of members) {
		if (isAlwaysInCrew(member)) leads.add(member.id);
	}
	const tagged = new Set(mentionsIn(text, members));
	const hinted = new Set(callsFor(text, members).map((call) => call.member.id));
	const all = new Set<string>([...leads, ...tagged, ...hinted]);
	return { leads, tagged, hinted, all };
}

/** Builds ComposerMention list matching every `@Name` currently present in `text`. */
export function composerMentionsFromText(text: string, members: readonly CrewMember[]): ComposerMention[] {
	const byId = membersById(members);
	return mentionsIn(text, members)
		.map((id) => byId.get(id))
		.filter((m): m is CrewMember => Boolean(m))
		.map((m): ComposerMention => ({ kind: "person", id: m.id, name: m.name }));
}

/** Adds `@Name ` at the end if not tagged, or removes all `@Name`/`@id` occurrences for `member` if already tagged. */
export function toggleMemberMentionInText(
	text: string,
	member: CrewMember,
	members: readonly CrewMember[],
): { text: string; mentions: ComposerMention[] } {
	const currentlyTagged = mentionsIn(text, members).includes(member.id);
	let next: string;
	if (!currentlyTagged) {
		if (!text.trim()) {
			next = `@${member.name} `;
		} else if (/\s$/.test(text)) {
			next = `${text}@${member.name} `;
		} else {
			next = `${text} @${member.name} `;
		}
	} else {
		next = removeMemberMentions(text, member);
	}
	return { text: next, mentions: composerMentionsFromText(next, members) };
}

function removeMemberMentions(text: string, member: CrewMember): string {
	const tokens = [...new Set([member.name, member.id].map((v) => v.trim().toLowerCase()).filter(Boolean))].sort(
		(a, b) => b.length - a.length,
	);
	let out = text;
	for (const token of tokens) {
		let lower = out.toLowerCase();
		let searchFrom = 0;
		while (searchFrom < lower.length) {
			const at = lower.indexOf("@", searchFrom);
			if (at < 0) break;
			if (at > 0 && !/\s/.test(lower.charAt(at - 1))) {
				searchFrom = at + 1;
				continue;
			}
			if (lower.startsWith(token, at + 1) && !continuesMentionName(lower, at + 1 + token.length)) {
				let end = at + 1 + token.length;
				if (out[end] === " ") end += 1;
				out = out.slice(0, at) + out.slice(end);
				lower = out.toLowerCase();
				searchFrom = at;
				continue;
			}
			searchFrom = at + 1;
		}
	}
	return out.replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
}

const DEFAULT_CAPTAIN_JOB_DESCRIPTION = "Plans every job and asks for your yes";

/** Builds the Crew section rows for the `@` menu (`polish-start-at.html`). */
export function crewStartMentionSuggestions(
	members: readonly CrewMember[],
	joining: ReadonlySet<string>,
	query: string,
	labels: { section: string; alreadyIn: string; captainDescription?: string },
): Suggestion[] {
	const needle = query.trim().toLowerCase();
	const ordered = orderedStripMembers(members);
	const describe = (member: CrewMember): string => {
		if (
			labels.captainDescription &&
			member.role === "captain" &&
			member.description.trim() === DEFAULT_CAPTAIN_JOB_DESCRIPTION
		) {
			return labels.captainDescription;
		}
		return member.description;
	};
	const matched = needle
		? ordered.filter(
				(m) =>
					m.name.toLowerCase().includes(needle) ||
					m.id.toLowerCase().includes(needle) ||
					describe(m).toLowerCase().includes(needle),
			)
		: ordered;
	return matched.map((member): Suggestion => {
		const detail = describe(member);
		return {
			value: `person:${member.id}`,
			label: member.name,
			detail: detail || undefined,
			section: labels.section,
			badge: joining.has(member.id) ? labels.alreadyIn : undefined,
			crewLook: member.look,
			mention: { kind: "person", id: member.id, name: member.name },
		};
	});
}

export function CrewStartStrip({
	members,
	text,
	readout,
	onToggleMember,
	onOpenMentionMenu,
	onOpenCrewPage,
}: {
	members: readonly CrewMember[];
	text: string;
	readout?: string;
	onToggleMember: (member: CrewMember) => void;
	onOpenMentionMenu: () => void;
	onOpenCrewPage: () => void;
}) {
	const { t } = useTranslation();
	const ordered = orderedStripMembers(members);
	const joining = joiningMemberIds(text, ordered);
	const overflow = ordered.length > MAX_VISIBLE_IN_STRIP ? ordered.length - VISIBLE_WITH_OVERFLOW : 0;
	const shown = overflow > 0 ? ordered.slice(0, VISIBLE_WITH_OVERFLOW) : ordered;

	return (
		<div className="mb-[18px] flex flex-col items-center">
			{readout ? (
				<p className="bhq-crew-start-readout" data-bhq-readout="" data-testid="crew-start-readout">
					{readout}
				</p>
			) : null}
			<div
				className="flex flex-wrap items-start justify-center gap-[14px] transition-opacity duration-150 ease-out motion-reduce:transition-none [[data-chat-composer-box]:has([data-composer-suggest-menu])_&]:pointer-events-none [[data-chat-composer-box]:has([data-composer-suggest-menu])_&]:opacity-0"
				data-testid="crew-start-strip"
			>
				{shown.map((member) => {
					const lead = joining.leads.has(member.id);
					const active = !lead && (joining.tagged.has(member.id) || joining.hinted.has(member.id));
					const state = lead ? "lead" : active ? "on" : "dim";
					const roleLabel = shortRoleForMember(member, t);
					return (
						<button
							key={member.id}
							type="button"
							aria-pressed={lead ? true : active}
							aria-disabled={lead ? true : undefined}
							data-crew-strip-member={member.id}
							data-crew-strip-state={state}
							onClick={() => {
								if (!lead) onToggleMember(member);
							}}
							className={cn(
								"bhq-crew-tile flex w-[72px] flex-col items-center gap-[6px] rounded-lg text-center text-xs font-medium leading-none transition-opacity select-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
								lead
									? "cursor-default text-muted-foreground"
									: active
										? " text-foreground"
										: " text-muted-foreground opacity-55 hover:opacity-85",
							)}
						>
							<span
								className={cn(
									"bhq-crew-tile-ring grid size-[40px] place-items-center rounded-full transition-shadow",
									active
										? "bg-[var(--crew-ring-active-bg)] shadow-[0_0_0_2px_var(--crew-ring-active)]"
										: lead
											? "bg-[var(--crew-ring-bg)] shadow-[0_0_0_1px_var(--crew-ring-lead)]"
											: "bg-[var(--crew-ring-bg)] shadow-[0_0_0_1px_var(--crew-ring-border)]",
								)}
							>
								<CrewFace member={member} className="size-[30px]" />
							</span>
							<span className="max-w-full truncate">{member.name}</span>
							<span className="bhq-crew-tile-role -mt-[3px] text-caption font-normal text-[var(--shell-faint,var(--color-text-passive))]">
								{roleLabel}
							</span>
						</button>
					);
				})}

				{overflow > 0 ? (
					<button
						type="button"
						data-crew-strip-overflow="true"
						onClick={onOpenMentionMenu}
						className="bhq-crew-tile flex w-[72px] flex-col items-center gap-[6px] rounded-lg py-0.5 text-center text-xs font-medium leading-none text-muted-foreground opacity-55 transition-opacity hover:opacity-85 outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						<span className="bhq-crew-tile-ring grid size-[40px] place-items-center rounded-full bg-[var(--crew-ring-bg)] text-xs font-semibold text-muted-foreground shadow-[0_0_0_1px_var(--crew-ring-border)]">
							+{overflow}
						</span>
						<span>{t("crew.start.more", "More")}</span>
						<span aria-hidden="true" className="-mt-[3px] h-[10.5px]" />
					</button>
				) : null}

				<button
					type="button"
					data-crew-strip-add="true"
					onClick={onOpenCrewPage}
					className="bhq-crew-tile flex w-[72px] flex-col items-center gap-[6px] rounded-lg py-0.5 text-center text-xs font-medium leading-none text-muted-foreground opacity-55 transition-opacity hover:opacity-85 outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span className="bhq-crew-tile-add-ring grid size-[40px] place-items-center rounded-full border border-dashed border-[var(--crew-ring-dashed)] bg-transparent shadow-[0_0_0_1px_var(--crew-ring-border)]">
						<Plus strokeWidth={2.25} aria-hidden="true" className="size-icon-md text-[var(--shell-faint,var(--color-text-passive))]" />
					</span>
					<span>{t("crew.start.add", "Add")}</span>
					<span aria-hidden="true" className="-mt-[3px] h-[10.5px]" />
				</button>
			</div>
		</div>
	);
}
