// Fork addition (Crew). Everyone in the room along the bottom of the Studio,
// with what they are doing: the same whichever way the room is turned, and
// the way in from the keyboard.
import { useTranslation } from "react-i18next";
import { Pencil } from "@/components/app-icons";
import { membersById } from "../../lib/crew/crew-jobs";
import type { CrewMember } from "../../types/crew";
import { CrewFace } from "../crew/CrewFace";
import { CrewStateGlyph } from "../crew/CrewStateGlyph";
import { Pressable } from "../ui/pressable";
import type { StudioTag } from "./StudioRoom";

export function StudioCrewRow({ members, tags, selectedId, onSelect, label, brief = false }: {
	members: ReadonlyArray<Pick<CrewMember, "id" | "look">>;
	tags: readonly StudioTag[];
	selectedId?: string;
	onSelect: (memberId: string) => void;
	/** Names the row when it is not the crew. */
	label?: string;
	/** Leaves out what everyone is doing, for more room to look at. */
	brief?: boolean;
}) {
	const { t } = useTranslation();
	return (
		<ul aria-label={label ?? t("crew.session.members")} className="studio-crew-row scrollbar-none" data-many={tags.length > 6 || undefined} data-brief={brief || undefined} data-testid="studio-crew-row">
			{tags.map(({ memberId, name, mark, markLabel, doing, holdsPen }) => {
				const member = membersById(members).get(memberId);
				return (
					<li key={memberId} className="min-w-0">
						<Pressable
							className="studio-crew-chip"
							aria-pressed={selectedId === memberId}
							data-studio-member={memberId}
							data-mark={mark}
							title={`${name} · ${doing}`}
							onClick={() => onSelect(memberId)}
						>
							{member ? <CrewFace member={member} size="md" /> : null}
							<span className="flex min-w-0 flex-col">
								<span className="flex items-center gap-1.5 text-control font-medium text-foreground">
									<span className="truncate">{name}</span>
									<CrewStateGlyph state={mark} label={markLabel} />
									{holdsPen ? <Pencil className="size-icon-xs shrink-0 text-accent-strong" aria-label={t("crew.panel.editing")} /> : null}
								</span>
								<span className="studio-crew-doing truncate text-xs text-muted-foreground">{doing}</span>
							</span>
						</Pressable>
					</li>
				);
			})}
		</ul>
	);
}
