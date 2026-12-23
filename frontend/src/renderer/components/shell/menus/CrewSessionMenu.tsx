import { useTranslation } from "react-i18next";
import { buildCrewSessionMenuModel, type CrewSessionMenuModelOptions } from "../../../lib/shell/menus";
import type { WorkspaceSession } from "../../../types/workspace";
import { MenuEntries, type MenuEntry } from "../../menu-model";
import { useSessionMenuEntries } from "../../SessionContextMenuItems";
import { ShellIcons } from "../shell-icons";
import { openInMenu } from "./SessionMenu";
import { ShellMenuHeader, ShellMenuScope, toMenuEntries } from "./ShellMenuEntries";

export interface CrewSessionMenuHeaderInfo {
	title: string;
	age?: string;
	working?: boolean;
	needsYou?: boolean;
}

export type CrewSessionMenuProps = Omit<CrewSessionMenuModelOptions, "openIn"> & {
	header?: CrewSessionMenuHeaderInfo;
	/** The session holding the crew's checkout; adds "Open in" to the menu. */
	ownerSession?: WorkspaceSession;
};

export function useCrewSessionMenuEntries(options: CrewSessionMenuProps): MenuEntry[] {
	const { t } = useTranslation();
	const { isCurrentCrewSession, isFinished, ownerSession, onOpenSession, onOpenCrewTab, onRename, onArchive } = options;
	const ownerEntries = useSessionMenuEntries(ownerSession);
	const openIn = ownerSession ? openInMenu(ownerEntries) : undefined;
	return toMenuEntries(
		buildCrewSessionMenuModel({ isCurrentCrewSession, isFinished, openIn, onOpenSession, onOpenCrewTab, onRename, onArchive }),
		t,
		openIn?.overrides,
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
