import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { buildProjectMenuModel, type ProjectMenuModelOptions } from "../../../lib/shell/menus";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { ShellIcons } from "../shell-icons";
import { ShellMenuHeader, ShellMenuScope, toMenuEntries } from "./ShellMenuEntries";

export interface ProjectMenuHeaderInfo {
	name: string;
	runningCount?: number;
	needsYouCount?: number;
}

export type ProjectMenuProps = ProjectMenuModelOptions & {
	header?: ProjectMenuHeaderInfo;
};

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

export function ProjectMenuItems({ header, ...props }: ProjectMenuProps) {
	const { t } = useTranslation();
	const entries = useProjectMenuEntries(props);
	const runningCount = header?.runningCount ?? 0;
	const needsYouCount = header?.needsYouCount ?? 0;
	return (
		<ShellMenuScope>
			{header ? (
				<ShellMenuHeader
					icon={<ShellIcons.FolderGit2 className="size-icon-sm shrink-0" aria-hidden="true" />}
					title={header.name}
					metaTone={runningCount === 0 && needsYouCount > 0 ? "warn" : undefined}
					meta={
						runningCount > 0 ? (
							<>
								<span className="bhq-ov-spin bhq-ov-spin--sm" aria-hidden="true" />
								<span>{t("shell.project.readoutRunning", { count: runningCount })}</span>
							</>
						) : needsYouCount > 0 ? (
							<span>{t("shell.project.readoutNeedsYou", { count: needsYouCount })}</span>
						) : undefined
					}
				/>
			) : null}
			<MenuEntries entries={entries} />
		</ShellMenuScope>
	);
}
