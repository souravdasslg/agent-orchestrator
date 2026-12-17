import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { buildProjectMenuModel, type ProjectMenuModelOptions } from "../../../lib/shell/menus";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { toMenuEntries } from "./ShellMenuEntries";

export type ProjectMenuProps = ProjectMenuModelOptions;

export function useProjectMenuEntries(options: ProjectMenuProps): MenuEntry[] {
	const { t } = useTranslation();
	const {
		pinned,
		archivedCount,
		canCrew,
		hasPath,
		onNewSession,
		onOpenLeadChat,
		onOpenBoard,
		onOpenMap,
		onOpenStudio,
		onOpenCrew,
		onOpenArchive,
		onCopyPath,
		onTogglePin,
		onOpenSettings,
		onRemoveProject,
	} = options;
	return useMemo(
		() =>
			toMenuEntries(
				buildProjectMenuModel({
					pinned,
					archivedCount,
					canCrew,
					hasPath,
					onNewSession,
					onOpenLeadChat,
					onOpenBoard,
					onOpenMap,
					onOpenStudio,
					onOpenCrew,
					onOpenArchive,
					onCopyPath,
					onTogglePin,
					onOpenSettings,
					onRemoveProject,
				}),
				t,
			),
		[
			archivedCount,
			canCrew,
			hasPath,
			onCopyPath,
			onNewSession,
			onOpenArchive,
			onOpenBoard,
			onOpenCrew,
			onOpenLeadChat,
			onOpenMap,
			onOpenSettings,
			onOpenStudio,
			onRemoveProject,
			onTogglePin,
			pinned,
			t,
		],
	);
}

export function ProjectMenuItems(props: ProjectMenuProps) {
	return <MenuEntries entries={useProjectMenuEntries(props)} />;
}
