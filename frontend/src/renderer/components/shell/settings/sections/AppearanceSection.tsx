import { Moon } from "lucide-react";
import { Monitor, Sun } from "@/components/app-icons";
import { useTranslation } from "react-i18next";
import type { AppLocale, MessageKey } from "../../../../i18n";
import { APP_LOCALES } from "../../../../i18n/locales";
import type { ThemePreference } from "../../../../lib/theme";
import { windowMaterialSupported, type WindowMaterial } from "../../../../lib/shell/window-material";
import { useLocaleStore } from "../../../../stores/locale-store";
import { useUiStore } from "../../../../stores/ui-store";
import { BridgePanel } from "../../../fork/BridgePanel";
import { WindowMaterialRow } from "../../../fork/WindowMaterialRow";
import { SettingsOptionMenu, type SettingsOption } from "../../../settings/SettingsOptionMenu";
import { Switch } from "../../../ui/switch";

const MATERIAL_PERCENT: Record<WindowMaterial, string> = {
	solid: "0%",
	subtle: "30%",
	glass: "60%",
};

export function AppearanceSection() {
	const { t } = useTranslation();
	const themePreference = useUiStore((s) => s.themePreference);
	const setThemePreference = useUiStore((s) => s.setThemePreference);
	const windowMaterial = useUiStore((s) => s.windowMaterial);
	const pointerCursor = useUiStore((s) => s.pointerCursor);
	const setPointerCursor = useUiStore((s) => s.setPointerCursor);
	const projectAvatars = useUiStore((s) => s.projectAvatars);
	const setProjectAvatars = useUiStore((s) => s.setProjectAvatars);
	const renderMath = useUiStore((s) => s.renderMath);
	const setRenderMath = useUiStore((s) => s.setRenderMath);
	const locale = useLocaleStore((s) => s.locale);
	const setLocale = useLocaleStore((s) => s.setLocale);
	const localeSaving = useLocaleStore((s) => s.saving);
	const localeSaveError = useLocaleStore((s) => s.saveError);

	const modeOptions: ReadonlyArray<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
		{ value: "light", label: t("settings.theme.light"), icon: Sun },
		{ value: "dark", label: t("settings.theme.dark"), icon: Moon },
		{ value: "system", label: t("settings.theme.system"), icon: Monitor },
	];

	const languageOptions: SettingsOption<AppLocale>[] = APP_LOCALES.map((value) => ({
		value,
		label: t(`settings.language.${value.replace("-", "")}` as MessageKey),
	}));

	const materialEnabled = windowMaterialSupported();
	const modeLabel = t(`settings.theme.${themePreference}` as "settings.theme.dark").toLowerCase();
	const materialLabel = t(`settings.windowMaterial.${windowMaterial}` as "settings.windowMaterial.subtle").toLowerCase();
	const readout = materialEnabled
		? `${modeLabel} · ${materialLabel} ${MATERIAL_PERCENT[windowMaterial]}`
		: modeLabel;

	return (
		<section aria-labelledby="fork-settings-appearance-heading" data-testid="fork-settings-section-appearance">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-appearance-heading">{t("settings.bhq.nav.appearance")}</h1>
					<p data-bhq-readout="">{readout}</p>
				</div>
			</header>

			<div className="bhq-settings-panel-stack">
				<BridgePanel faceClassName="bhq-settings-pad-face">
					<div className="settings-row-bar flex items-center justify-between gap-4">
						<span className="text-control font-semibold text-foreground">{t("settings.bhq.appearance.mode")}</span>
						<div
							aria-label={t("settings.bhq.appearance.mode")}
							className="bhq-settings-seg"
							role="radiogroup"
						>
							{modeOptions.map(({ value, label, icon: Icon }) => {
								const selected = themePreference === value;
								return (
									<button
										key={value}
										aria-checked={selected}
										className="bhq-settings-seg-btn"
										data-mode-option={value}
										onClick={() => setThemePreference(value)}
										role="radio"
										type="button"
									>
										<Icon aria-hidden="true" className="size-icon-xs shrink-0" />
										<span>{label}</span>
									</button>
								);
							})}
						</div>
					</div>
					{materialEnabled ? (
						<div className="mt-5 -mx-4 -mb-3.5">
							<WindowMaterialRow />
						</div>
					) : null}
				</BridgePanel>

				<BridgePanel faceClassName="bhq-settings-list-face">
					<div className="settings-row-bar bhq-settings-rw">
						<div className="bhq-settings-rw-copy">
							<div className="bhq-settings-rw-title">{t("settings.language")}</div>
							{localeSaveError ? (
								<div className="bhq-settings-rw-sub text-error" role="alert">
									{t("settings.language.saveFailed")}
								</div>
							) : null}
						</div>
						<div className="bhq-settings-rw-ctl">
							<SettingsOptionMenu
								aria-label={t("settings.language")}
								disabled={localeSaving}
								onChange={(next) => {
									void setLocale(next);
								}}
								options={languageOptions}
								value={locale}
							/>
						</div>
					</div>

					<div className="settings-row-bar bhq-settings-rw">
						<div className="bhq-settings-rw-copy">
							<div className="bhq-settings-rw-title">{t("settings.bhq.appearance.pointerLabel")}</div>
							<div className="bhq-settings-rw-sub">{t("settings.bhq.appearance.pointerDesc")}</div>
						</div>
						<div className="bhq-settings-rw-ctl">
							<Switch
								aria-label={t("settings.bhq.appearance.pointerLabel")}
								checked={pointerCursor}
								onCheckedChange={setPointerCursor}
							/>
						</div>
					</div>

					<div className="settings-row-bar bhq-settings-rw">
						<div className="bhq-settings-rw-copy">
							<div className="bhq-settings-rw-title">{t("settings.bhq.appearance.avatarsLabel")}</div>
							<div className="bhq-settings-rw-sub">{t("settings.bhq.appearance.avatarsDesc")}</div>
						</div>
						<div className="bhq-settings-rw-ctl">
							<Switch
								aria-label={t("settings.bhq.appearance.avatarsLabel")}
								checked={projectAvatars}
								onCheckedChange={setProjectAvatars}
							/>
						</div>
					</div>

					<div className="settings-row-bar bhq-settings-rw">
						<div className="bhq-settings-rw-copy">
							<div className="bhq-settings-rw-title">{t("settings.bhq.appearance.mathLabel")}</div>
							<div className="bhq-settings-rw-sub">{t("settings.bhq.appearance.mathDesc")}</div>
						</div>
						<div className="bhq-settings-rw-ctl">
							<Switch
								aria-label={t("settings.bhq.appearance.mathLabel")}
								checked={renderMath}
								onCheckedChange={setRenderMath}
							/>
						</div>
					</div>
				</BridgePanel>
			</div>
		</section>
	);
}
