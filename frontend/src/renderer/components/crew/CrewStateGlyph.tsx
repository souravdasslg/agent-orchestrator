// Fork addition (Crew). A member's state in the sidebar's own glyphs.
import { useTranslation } from "react-i18next";
import { Check, CircleDashed, Hourglass, Pause } from "@/components/app-icons";
import type { CrewMark } from "../../lib/crew/crew-next-step";
import { SessionActivityGlyph, SessionMarkerIcon } from "../SessionMarkerGlyph";

/** `label` replaces the crew's own word for the state. */
export function CrewStateGlyph({ state, label: given }: { state: CrewMark; label?: string }) {
	const { t } = useTranslation();
	const label = given ?? (state === "off" ? t("crew.sidebar.calledLast") : state === "next" ? t("crew.sidebar.next") : t(`crew.state.${state}`));
	return (
		<span className="inline-flex size-3 shrink-0 items-center justify-center" role="img" aria-label={label} title={label} data-crew-state={state}>
			{state === "working" ? <SessionActivityGlyph state="working" aria-hidden="true" /> : null}
			{state === "waiting" ? <SessionMarkerIcon marker="input" aria-hidden="true" /> : null}
			{state === "failed" ? <SessionMarkerIcon marker="attention" aria-hidden="true" /> : null}
			{state === "done" ? <Check aria-hidden="true" className="size-icon-xs text-muted-foreground" /> : null}
			{state === "paused" ? <Pause aria-hidden="true" className="size-icon-xs text-muted-foreground" /> : null}
			{state === "next" ? <Hourglass aria-hidden="true" className="size-icon-xs text-muted-foreground" /> : null}
			{state === "off" ? <CircleDashed aria-hidden="true" className="size-icon-xs text-passive" /> : null}
			{state === "idle" ? <SessionActivityGlyph state="read" aria-hidden="true" /> : null}
		</span>
	);
}
