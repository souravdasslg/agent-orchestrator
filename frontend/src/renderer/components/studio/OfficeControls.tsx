// Fork addition (Crew). What the Studio's office adds to the view's buttons:
// the overview and back in, the time of day, and the way to the simple room.
import { useTranslation } from "react-i18next";
import { Building2, Maximize2, SlidersHorizontal } from "@/components/app-icons";
import { Button } from "../ui/button";
import { ShortcutCaps } from "../ui/kbd";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu";
import type { OfficeSettings } from "./useOfficeSettings";

/** The hours to choose from; without one the office keeps your clock's time. */
export const OFFICE_HOURS = { morning: 7.6, midday: 12.5, evening: 18.2, night: 22 } as const;
export type OfficeTime = keyof typeof OFFICE_HOURS | "clock";
const TIMES: readonly OfficeTime[] = ["clock", "morning", "midday", "evening", "night"];

export function OfficeControls({ office, ready, walking, settings, onWalk, onOffice }: {
	/** Whether the office is on screen, not the simple room. */
	office: boolean;
	ready: boolean;
	walking: boolean;
	settings: OfficeSettings;
	onWalk: (on: boolean) => void;
	onOffice: (on: boolean) => void;
}) {
	const { t } = useTranslation();
	return (
		<div className="studio-office-controls">
			{office ? (
				<Button type="button" size="sm" variant="secondary" disabled={!ready} data-testid="studio-walk" onClick={() => onWalk(!walking)}>
					{walking ? <Maximize2 className="size-icon-sm" aria-hidden="true" /> : <Building2 className="size-icon-sm" aria-hidden="true" />}
					<span>{t(walking ? "studio.office.overview" : "studio.office.walkIn")}</span>
					<ShortcutCaps keys={["M"]} />
				</Button>
			) : null}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button type="button" size="icon-sm" variant="secondary" aria-label={t("studio.office.options")} data-testid="studio-office-options">
						<SlidersHorizontal className="size-icon-sm" aria-hidden="true" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start">
					{office ? (
						<>
							<DropdownMenuLabel>{t("studio.office.time")}</DropdownMenuLabel>
							<DropdownMenuRadioGroup value={settings.time} onValueChange={(value) => settings.setTime(value as OfficeTime)}>
								{TIMES.map((each) => <DropdownMenuRadioItem key={each} value={each}>{t(`studio.office.${each}`)}</DropdownMenuRadioItem>)}
							</DropdownMenuRadioGroup>
							<DropdownMenuSeparator />
							<DropdownMenuCheckboxItem checked={settings.sound} onCheckedChange={(on) => settings.setSound(on)}>{t("studio.office.sound")}</DropdownMenuCheckboxItem>
							<DropdownMenuSeparator />
						</>
					) : null}
					<DropdownMenuLabel>{t("studio.office.room")}</DropdownMenuLabel>
					<DropdownMenuRadioGroup value={office ? "on" : "off"} onValueChange={(value) => onOffice(value === "on")}>
						<DropdownMenuRadioItem value="on">{t("studio.office.new")}</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="off">{t("studio.office.simple")}</DropdownMenuRadioItem>
					</DropdownMenuRadioGroup>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
