import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { buildCrewSessionMenuModel, type CrewSessionMenuModelOptions } from "../../../lib/shell/menus";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { toMenuEntries } from "./ShellMenuEntries";

export type CrewSessionMenuProps = CrewSessionMenuModelOptions;

export function useCrewSessionMenuEntries(options: CrewSessionMenuProps): MenuEntry[] {
	const { t } = useTranslation();
	const { isCurrentCrewSession, isFinished, onOpenSession, onOpenCrewTab, onRename, onArchive } = options;
	return useMemo(
		() =>
			toMenuEntries(
				buildCrewSessionMenuModel({
					isCurrentCrewSession,
					isFinished,
					onOpenSession,
					onOpenCrewTab,
					onRename,
					onArchive,
				}),
				t,
			),
		[isCurrentCrewSession, isFinished, onArchive, onOpenCrewTab, onOpenSession, onRename, t],
	);
}

export function CrewSessionMenuItems(props: CrewSessionMenuProps) {
	return <MenuEntries entries={useCrewSessionMenuEntries(props)} />;
}
