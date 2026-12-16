import { useTranslation } from "react-i18next";
import { useStayAwake } from "../../hooks/useStayAwake";
import { cn } from "../../lib/utils";
import { Switch } from "../ui/switch";
import { SettingsRow } from "../settings/SettingsRow";

export function GeneralStayAwakeRow() {
	const { t } = useTranslation();
	const stayAwake = useStayAwake(true);
	if (!stayAwake.supported) return null;
	return (
		<SettingsRow
			label={t("mobile.keepAwake.label")}
			description={
				<span className={cn(stayAwake.error && "text-error")} role={stayAwake.error ? "alert" : undefined}>
					{stayAwake.error ?? t("mobile.keepAwake.combinedHelp")}
				</span>
			}
		>
			<Switch
				aria-label={t("mobile.keepAwake.label")}
				checked={stayAwake.on}
				disabled={stayAwake.busy}
				onCheckedChange={(next) => {
					if (next) stayAwake.setLid(true);
					else stayAwake.set(false, true);
				}}
			/>
		</SettingsRow>
	);
}
