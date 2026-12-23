// Fork addition (Crew). A crew session's members in its header: one face each,
// a name on the one being read, and a corner mark when a member is at work,
// needs you or stopped. Members past the sixth wait in a "+N" menu.
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import type { CrewMember } from "../../types/crew";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { CrewFace } from "./CrewFace";
import "./crew-session.css";

export type CrewFaceMark = "working" | "input" | "failed";

export interface CrewFaceItem {
	member: CrewMember;
	mark?: CrewFaceMark;
	/** What the member is doing and what it runs on, for the tooltip and screen readers. */
	details: readonly string[];
}

const MAX_FACES = 6;

const MARK_TEXT: Record<CrewFaceMark, string> = { working: "", input: "?", failed: "!" };

function splitFaces(items: readonly CrewFaceItem[], selectedId: string | undefined) {
	const shown = items.slice(0, MAX_FACES);
	const selected = items.find((item) => item.member.id === selectedId);
	if (selected && !shown.includes(selected)) shown[MAX_FACES - 1] = selected;
	return { shown, hidden: items.filter((item) => !shown.includes(item)) };
}

function FaceMark({ mark }: { mark: CrewFaceMark | undefined }) {
	return mark ? (
		<span className="bhq-face-mark" data-mark={mark} aria-hidden="true">
			{MARK_TEXT[mark]}
		</span>
	) : null;
}

export function CrewFaceSwitcher({ items, selectedId, onSelect }: {
	items: readonly CrewFaceItem[];
	selectedId?: string;
	onSelect: (memberId: string) => void;
}) {
	const { t } = useTranslation();
	if (items.length === 0) return null;
	const { shown, hidden } = splitFaces(items, selectedId);
	const hiddenMark = (["input", "failed", "working"] as const).find((mark) => hidden.some((item) => item.mark === mark));
	return (
		<div className="bhq-faces" role="group" aria-label={t("crew.session.memberSwitcherAria")} data-testid="crew-member-switcher">
			{shown.map(({ member, mark, details }) => {
				const selected = member.id === selectedId;
				return (
					<Tooltip key={member.id}>
						<TooltipTrigger asChild>
							<Button
								type="button"
								size={selected ? "sm" : "icon-sm"}
								variant="quiet"
								data-slot="button"
								aria-pressed={selected}
								aria-label={[member.name, ...details].join(", ")}
								data-testid={`crew-switch-${member.id}`}
								data-face-mark={mark}
								onClick={() => onSelect(member.id)}
							>
								<span className="relative inline-flex">
									<CrewFace member={member} size={selected ? "xs" : "sm"} />
									<FaceMark mark={mark} />
								</span>
								{selected ? <span className="bhq-face-name">{member.name}</span> : null}
							</Button>
						</TooltipTrigger>
						<TooltipContent side="bottom">
							<p className="font-medium">{member.name}</p>
							{details.map((detail) => (
								<p key={detail} className="text-muted-foreground">{detail}</p>
							))}
						</TooltipContent>
					</Tooltip>
				);
			})}
			{hidden.length > 0 ? (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							type="button"
							size="sm"
							variant="quiet"
							aria-label={t("crew.session.moreMembers", { count: hidden.length })}
							data-testid="crew-switch-more"
						>
							<span className={cn("relative", hiddenMark && "pr-2")}>
								+{hidden.length}
								<FaceMark mark={hiddenMark} />
							</span>
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" side="bottom">
						{hidden.map(({ member, mark, details }) => (
							<DropdownMenuItem key={member.id} data-testid={`crew-switch-${member.id}`} onSelect={() => onSelect(member.id)}>
								<span className="relative inline-flex">
									<CrewFace member={member} size="xs" />
									<FaceMark mark={mark} />
								</span>
								<span>{member.name}</span>
								{details[0] ? <span className="ml-auto pl-4 text-muted-foreground">{details[0]}</span> : null}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			) : null}
		</div>
	);
}
