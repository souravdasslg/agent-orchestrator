import { useTranslation } from "react-i18next";
import { useWindowMaterialRestartRequired, type WindowMaterial } from "../../lib/shell/window-material";
import { useUiStore } from "../../stores/ui-store";
import { BridgePanel } from "./BridgePanel";

const MATERIAL_OPTIONS: ReadonlyArray<{
	value: WindowMaterial;
	labelKey: "settings.windowMaterial.solid" | "settings.windowMaterial.subtle" | "settings.windowMaterial.glass";
	percent: string;
}> = [
	{ value: "solid", labelKey: "settings.windowMaterial.solid", percent: "0%" },
	{ value: "subtle", labelKey: "settings.windowMaterial.subtle", percent: "30%" },
	{ value: "glass", labelKey: "settings.windowMaterial.glass", percent: "60%" },
];

export function WindowMaterialRow() {
	const { t } = useTranslation();
	const windowMaterial = useUiStore((state) => state.windowMaterial);
	const setWindowMaterial = useUiStore((state) => state.setWindowMaterial);
	const restartRequired = useWindowMaterialRestartRequired();

	return (
		<div data-slot="settings-row" data-bhq-material-picker="" className="flex flex-col gap-2.5 px-4 py-3.5">
			<div className="text-control font-semibold text-foreground">{t("settings.windowMaterial")}</div>
			<div
				role="radiogroup"
				aria-label={t("settings.windowMaterial")}
				className="grid grid-cols-3 gap-3"
			>
				{MATERIAL_OPTIONS.map((option) => {
					const selected = windowMaterial === option.value;
					return (
						<button
							key={option.value}
							type="button"
							role="radio"
							aria-checked={selected}
							data-bhq-material-option={option.value}
							onClick={() => setWindowMaterial(option.value)}
							className="text-left outline-none"
						>
							<BridgePanel tone={selected ? "on" : "default"} faceClassName="p-2">
								<div data-bhq-material-preview={option.value}>
									<span data-bhq-material-horizon="" />
									<span data-bhq-material-pane={option.value}>
										<i />
										<i />
										<i />
									</span>
								</div>
								<div className="flex items-center justify-between px-1 pt-2 pb-0.5 text-control font-medium text-foreground">
									<span>{t(option.labelKey)}</span>
									<span data-bhq-mono="">{option.percent}</span>
								</div>
							</BridgePanel>
						</button>
					);
				})}
			</div>
			<p className="text-xs text-muted-foreground">
				{t("settings.windowMaterial.terminalNote")}
				{windowMaterial !== "solid" && restartRequired ? ` ${t("settings.windowTranslucencyRestartHint")}` : ""}
			</p>
		</div>
	);
}
