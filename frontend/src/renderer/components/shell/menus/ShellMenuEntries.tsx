import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { Map as MapIcon, SquareKanban } from "lucide-react";
import {
	Archive,
	Building2,
	Code2,
	Copy,
	GitBranch,
	GitFork,
	GitPullRequest,
	Link,
	MessageSquare,
	MessagesSquare,
	Pencil,
	Pin,
	PinOff,
	Plus,
	SlidersHorizontal,
	SquareArrowOutUpRight,
	Trash2,
	Users,
} from "@/components/app-icons";
import type { ShellMenuIconName, ShellMenuItem } from "../../../lib/shell/menus";
import { dropdownMenuKit, MenuKitContext, type MenuEntry } from "../../menu-model";

export const SHELL_MENU_WIDTH_CLASS = "w-60";

export interface SubmenuOverride {
	icon?: ReactNode;
	items: MenuEntry[];
	onOpenChange?: (open: boolean) => void;
}

export function shellMenuIcon(name: ShellMenuIconName, className?: string): ReactNode {
	switch (name) {
		case "plus":
			return <Plus className={className} aria-hidden="true" />;
		case "message-square":
			return <MessageSquare className={className} aria-hidden="true" />;
		case "messages-square":
			return <MessagesSquare className={className} aria-hidden="true" />;
		case "square-kanban":
			return <SquareKanban className={className} aria-hidden="true" />;
		case "map":
			return <MapIcon className={className} aria-hidden="true" />;
		case "building":
			return <Building2 className={className} aria-hidden="true" />;
		case "users":
			return <Users className={className} aria-hidden="true" />;
		case "archive":
			return <Archive className={className} aria-hidden="true" />;
		case "copy":
			return <Copy className={className} aria-hidden="true" />;
		case "pin":
			return <Pin className={className} aria-hidden="true" />;
		case "pin-off":
			return <PinOff className={className} aria-hidden="true" />;
		case "sliders":
			return <SlidersHorizontal className={className} aria-hidden="true" />;
		case "trash":
			return <Trash2 className={className} aria-hidden="true" />;
		case "open-external":
			return <SquareArrowOutUpRight className={className} aria-hidden="true" />;
		case "pencil":
			return <Pencil className={className} aria-hidden="true" />;
		case "git-fork":
			return <GitFork className={className} aria-hidden="true" />;
		case "code":
			return <Code2 className={className} aria-hidden="true" />;
		case "git-pull-request":
			return <GitPullRequest className={className} aria-hidden="true" />;
		case "git-branch":
			return <GitBranch className={className} aria-hidden="true" />;
		case "link":
			return <Link className={className} aria-hidden="true" />;
	}
}

export function toMenuEntries(
	items: readonly ShellMenuItem[],
	t: TFunction,
	submenuOverrides?: Readonly<Record<string, SubmenuOverride | undefined>>,
): MenuEntry[] {
	return items.map((item): MenuEntry => {
		if (item.kind === "separator") {
			return { kind: "separator", id: item.id };
		}
		if (item.kind === "submenu") {
			const label = t(item.labelKey);
			const override = submenuOverrides?.[item.id];
			if (item.enabled && override && override.items.length > 0) {
				return {
					kind: "submenu",
					id: item.id,
					label,
					icon: override.icon ?? shellMenuIcon(item.icon),
					items: override.items,
					onOpenChange: override.onOpenChange,
				};
			}
			const disabledTitle = item.disabledReasonKey ? t(item.disabledReasonKey) : undefined;
			return {
				kind: "item",
				id: item.id,
				label,
				icon: shellMenuIcon(item.icon),
				disabled: true,
				title: disabledTitle,
			};
		}
		const label = t(item.labelKey);
		const disabledTitle = !item.enabled
			? (item.disabledReason ?? (item.disabledReasonKey ? t(item.disabledReasonKey) : undefined))
			: undefined;
		return {
			kind: "item",
			id: item.id,
			label,
			icon: shellMenuIcon(item.icon),
			accelerator: item.accelerator,
			shortcutId: item.shortcutId,
			shortcut: item.hint,
			count: item.count,
			disabled: !item.enabled,
			destructive: item.destructive,
			title: disabledTitle,
			onSelect: item.enabled ? item.action : undefined,
		};
	});
}

export function ShellDropdownMenuScope({ children }: { children: ReactNode }) {
	return <MenuKitContext.Provider value={dropdownMenuKit}>{children}</MenuKitContext.Provider>;
}
