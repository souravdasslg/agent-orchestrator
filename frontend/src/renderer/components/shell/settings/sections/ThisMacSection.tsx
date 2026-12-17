import { useTranslation } from "react-i18next";
import type { EditorId } from "../../../../../shared/editor-handoff";
import { useEditorPreference, useSetPreferredEditor } from "../../../../hooks/useEditorHandoff";
import { useStayAwake } from "../../../../hooks/useStayAwake";
import { isMacPlatform } from "../../../../lib/platform";
import { cn } from "../../../../lib/utils";
import { BridgePanel } from "../../../fork/BridgePanel";
import { GeneralStayAwakeRow } from "../../../fork/GeneralStayAwakeRow";
import { OpenTargetIcon } from "../../../OpenTargetIcon";
import { CliLinkSettings } from "../../../settings/CliLinkSettingsRow";
import { CliShadowSettingsRow } from "../../../settings/CliShadowSettingsRow";
import { SettingsOptionMenu, type SettingsOption } from "../../../settings/SettingsOptionMenu";

export function ThisMacSection() {
	const { t } = useTranslation();
	const mac = isMacPlatform();
	const stayAwake = useStayAwake(true);
	const editorPref = useEditorPreference();
	const setPreferredEditor = useSetPreferredEditor();

	const editors = editorPref.data?.editors ?? [];
	const preferredEditorId = editorPref.data?.preferredEditorId;
	const preferredEditor = editors.find((editor) => editor.id === preferredEditorId);
	const editorOptions: SettingsOption<string>[] = editors.map((editor) => ({
		value: editor.id,
		label: editor.name,
		icon: <OpenTargetIcon className="size-icon-sm shrink-0" target={editor} />,
	}));

	const editorFailed = setPreferredEditor.isError || editorPref.isError;
	const editorNote = setPreferredEditor.isError
		? t("settings.defaultEditor.saveFailed")
		: editorPref.isError
			? t("settings.defaultEditor.loadFailed")
			: editorPref.data && editors.length === 0
				? t("editor.noEditorInstalled")
				: editorPref.data && !preferredEditor
					? t("settings.defaultEditor.notInstalled")
					: null;

	const readoutParts = [
		stayAwake.on || stayAwake.lidOn ? t("settings.bhq.mac.awake") : t("settings.bhq.mac.asleep"),
		...(stayAwake.lidOn ? [t("settings.bhq.mac.closedLidArmed")] : []),
		...(preferredEditor ? [preferredEditor.name.toLowerCase()] : []),
	];

	return (
		<section aria-labelledby="fork-settings-mac-heading" data-testid="fork-settings-section-thisMac">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-mac-heading">
						{mac ? t("settings.bhq.nav.thisMac") : t("settings.bhq.nav.thisComputer")}
					</h1>
					<p data-bhq-readout="">{readoutParts.join(" · ")}</p>
				</div>
			</header>

			<div className="bhq-settings-gh" data-first="true">
				<div data-bhq-section-label="">{t("settings.bhq.mac.groupAwake")}</div>
			</div>
			<BridgePanel faceClassName="bhq-settings-list-face">
				<div className="bhq-settings-embedded-rows">
					<GeneralStayAwakeRow />
				</div>
			</BridgePanel>

			<div className="bhq-settings-gh">
				<div data-bhq-section-label="">{t("settings.bhq.mac.groupCli")}</div>
			</div>
			<BridgePanel faceClassName="bhq-settings-list-face">
				<div className="bhq-settings-embedded-rows">
					<CliLinkSettings />
					<CliShadowSettingsRow />
				</div>
			</BridgePanel>

			<div className="bhq-settings-gh">
				<div data-bhq-section-label="">{t("settings.bhq.mac.groupApps")}</div>
				{preferredEditor ? (
					<div className="bhq-settings-gr">{t("settings.bhq.mac.opensIn", { editor: preferredEditor.name })}</div>
				) : null}
			</div>
			<BridgePanel faceClassName="bhq-settings-list-face">
				<div className="settings-row-bar bhq-settings-rw">
					<div className="bhq-settings-rw-copy">
						<div className="bhq-settings-rw-title">{t("settings.defaultEditor.label")}</div>
						{editorNote ? (
							<div
								className={cn("bhq-settings-rw-sub", editorFailed && "text-error")}
								role={editorFailed ? "alert" : undefined}
							>
								{editorNote}
							</div>
						) : null}
					</div>
					<div className="bhq-settings-rw-ctl">
						<SettingsOptionMenu
							aria-label={t("settings.defaultEditor.label")}
							disabled={editorPref.isPending || setPreferredEditor.isPending || editors.length === 0}
							onChange={(editorId) => setPreferredEditor.mutate(editorId as EditorId)}
							options={editorOptions}
							placeholder={t("editor.chooseEditor")}
							value={preferredEditorId ?? ""}
						/>
					</div>
				</div>
			</BridgePanel>
		</section>
	);
}
