import { useLayoutEffect, useMemo, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { Map as MapIcon, SquareKanban } from "lucide-react";
import {
	Archive,
	Building2,
	Code2,
	Copy,
	FileText,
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
import { contextMenuKit, dropdownMenuKit, MenuKitContext, useMenuKit, type MenuEntry, type MenuKit } from "../../menu-model";
import { dismissHoverCards } from "../../ui/hover-card";
import "../overlays.css";

export const SHELL_MENU_WIDTH_CLASS = "w-60";

export interface SubmenuOverride {
	icon?: ReactNode;
	items: MenuEntry[];
	onOpenChange?: (open: boolean) => void;
}

const MAC_MODIFIER_GLYPHS = new Set(["⌃", "⌥", "⇧", "⌘"]);

export function splitMenuShortcutCaps(raw: string): string[] {
	const chars = Array.from(raw);
	if (chars.length > 0 && MAC_MODIFIER_GLYPHS.has(chars[0]!)) {
		const caps: string[] = [];
		let index = 0;
		while (index < chars.length && MAC_MODIFIER_GLYPHS.has(chars[index]!)) {
			caps.push(chars[index]!);
			index += 1;
		}
		if (index < chars.length) {
			caps.push(chars.slice(index).join(""));
		}
		return caps;
	}
	if (raw.includes("+") && raw.length > 1) {
		const parts: string[] = [];
		let start = 0;
		for (let i = 0; i < raw.length; i += 1) {
			if (raw[i] === "+" && i > start) {
				parts.push(raw.slice(start, i));
				start = i + 1;
			}
		}
		if (start < raw.length) parts.push(raw.slice(start));
		return parts;
	}
	return [raw];
}

function ShellMenuShortcut({ children, "aria-hidden": ariaHidden }: { children?: ReactNode; "aria-hidden"?: "true" }) {
	if (typeof children === "number" || (typeof children === "string" && children.startsWith("#"))) {
		return (
			<span data-shell-menu-stat="true" aria-hidden={ariaHidden}>
				{children}
			</span>
		);
	}
	if (typeof children === "string" && children.length > 0) {
		const caps = splitMenuShortcutCaps(children);
		return (
			<span data-shell-menu-caps="true" aria-hidden={ariaHidden}>
				{caps.map((cap, index) => (
					<kbd key={`${cap}-${index}`}>{cap}</kbd>
				))}
			</span>
		);
	}
	return null;
}

const shellContextMenuKit: MenuKit = { ...contextMenuKit, Shortcut: ShellMenuShortcut };
const shellDropdownMenuKit: MenuKit = { ...dropdownMenuKit, Shortcut: ShellMenuShortcut };

export function ShellMenuHeader({
	icon,
	title,
	meta,
	metaTone,
}: {
	icon?: ReactNode;
	title: string;
	meta?: ReactNode;
	metaTone?: "warn";
}) {
	return (
		<div className="bhq-menu-header" data-shell-menu-header="true">
			{icon}
			<span className="bhq-menu-header-title">{title}</span>
			{meta ? (
				<span className="bhq-menu-header-meta" data-tone={metaTone}>
					{meta}
				</span>
			) : null}
		</div>
	);
}

export function ShellMenuScope({ kind, children }: { kind?: MenuKit["kind"]; children: ReactNode }) {
	const parentKit = useMenuKit();
	const resolvedKind = kind ?? parentKit.kind;
	const kit = useMemo(
		() => (resolvedKind === "dropdown" ? shellDropdownMenuKit : shellContextMenuKit),
		[resolvedKind],
	);
	useLayoutEffect(() => {
		dismissHoverCards();
	}, []);
	return <MenuKitContext.Provider value={kit}>{children}</MenuKitContext.Provider>;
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
		case "file-text":
			return <FileText className={className} aria-hidden="true" />;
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
	return <ShellMenuScope kind="dropdown">{children}</ShellMenuScope>;
}
