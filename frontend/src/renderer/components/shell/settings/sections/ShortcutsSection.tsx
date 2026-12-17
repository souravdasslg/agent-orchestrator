import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { APP_SHORTCUTS, isSplitPaneShortcut } from "../../../../../shared/shortcuts";
import { useSplitPanesEnabled } from "../../../../lib/split-panes";
import { useKeybindingsStore } from "../../../../stores/keybindings-store";
import { KeyboardShortcutsContent } from "../../../settings/KeyboardShortcutsContent";

export function ShortcutsSection() {
	const { t } = useTranslation();
	const overrides = useKeybindingsStore((s) => s.overrides);
	const splitPanes = useSplitPanesEnabled();

	const { total, modified } = useMemo(() => {
		const visible = APP_SHORTCUTS.filter((s) => splitPanes || !isSplitPaneShortcut(s.id));
		const visibleIds = new Set(visible.map((s) => s.id));
		const modifiedCount = Object.keys(overrides).filter((id) => visibleIds.has(id as (typeof visible)[number]["id"])).length;
		return { total: visible.length, modified: modifiedCount };
	}, [overrides, splitPanes]);

	return (
		<section aria-labelledby="fork-settings-shortcuts-heading" data-testid="fork-settings-section-shortcuts">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-shortcuts-heading">{t("settings.bhq.nav.shortcuts")}</h1>
					<p data-bhq-readout="">{t("settings.bhq.shortcuts.readout", { total, modified })}</p>
				</div>
			</header>

			<div className="bhq-settings-upstream-stack">
				<KeyboardShortcutsContent active bounded={false} titleHidden />
			</div>
		</section>
	);
}
