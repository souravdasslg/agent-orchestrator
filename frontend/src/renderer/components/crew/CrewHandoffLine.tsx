// Fork addition (Crew). The line under a message that handed editing over.
import { useTranslation } from "react-i18next";
import { ArrowRight, Pencil } from "@/components/app-icons";
import { shellEnabled } from "../../lib/shell/shell-flag";
import type { CrewMember } from "../../types/crew";
import { CrewFace } from "./CrewFace";

export function CrewHandoffLine({ from, to }: { from: string; to: CrewMember }) {
	const { t } = useTranslation();
	const shellOn = shellEnabled();
	const Icon = shellOn ? Pencil : ArrowRight;
	return (
		<p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-crew-handoff={to.id}>
			<Icon aria-hidden="true" className="size-icon-xs shrink-0" />
			<span>{shellOn ? t("crew.session.handedOverTo", { from }) : t("crew.room.handedTo")}</span>
			<CrewFace member={to} size="xs" />
			<span className="font-medium text-foreground">{to.name}</span>
		</p>
	);
}
