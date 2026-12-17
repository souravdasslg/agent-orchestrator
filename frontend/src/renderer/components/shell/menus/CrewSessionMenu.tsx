import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { buildCrewSessionMenuModel, type CrewSessionMenuModelOptions } from "../../../lib/shell/menus";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { ShellIcons } from "../shell-icons";
import { ShellMenuHeader, ShellMenuScope, toMenuEntries } from "./ShellMenuEntries";

export interface CrewSessionMenuHeaderInfo {
	title: string;
	age?: string;
	working?: boolean;
	needsYou?: boolean;
}

export type CrewSessionMenuProps = CrewSessionMenuModelOptions & {
	header?: CrewSessionMenuHeaderInfo;
};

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

export function CrewSessionMenuItems({ header, ...props }: CrewSessionMenuProps) {
	const entries = useCrewSessionMenuEntries(props);
	return (
		<ShellMenuScope>
			{header ? (
				<ShellMenuHeader
					icon={
						header.needsYou ? (
							<span className="bhq-ov-q" aria-hidden="true">?</span>
						) : header.working ? (
							<span className="bhq-ov-spin bhq-ov-spin--sm" aria-hidden="true" />
						) : (
							<ShellIcons.Users className="size-icon-sm shrink-0" aria-hidden="true" />
						)
					}
					title={header.title}
					meta={header.age}
				/>
			) : null}
			<MenuEntries entries={entries} />
		</ShellMenuScope>
	);
}
