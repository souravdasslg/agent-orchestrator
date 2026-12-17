import type { InspectorLauncherItem, InspectorView } from "@aoagents/product-ui";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Plus } from "@/components/app-icons";
import { cn } from "../../../lib/utils";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "../../ui/dropdown-menu";
import {
	DETAILS_CREW_DEFAULT_VISIBLE_TABS,
	DETAILS_DEFAULT_VISIBLE_TABS,
	partitionDetailsTabs,
	type DetailsTabItem,
} from "./details-tabs";
import "./details.css";

const ESTIMATED_TAB_WIDTH_PX = 64;
const ADD_PANEL_RESERVE_PX = 88;
const MORE_BUTTON_RESERVE_PX = 56;

export interface DetailsTabStripProps {
	activeView: InspectorView;
	tabs: readonly DetailsTabItem[];
	launcherTabs: readonly InspectorLauncherItem[];
	hasCrew?: boolean;
	isVisible: boolean;
	tabMenuOpen: boolean;
	onTabMenuOpenChange: (open: boolean) => void;
	onViewChange: (view: InspectorView) => void;
	onOpenLauncherTab: (view: InspectorView) => void;
}

export function DetailsTabStrip({
	activeView,
	tabs,
	launcherTabs,
	hasCrew = false,
	isVisible,
	tabMenuOpen,
	onTabMenuOpenChange,
	onViewChange,
	onOpenLauncherTab,
}: DetailsTabStripProps) {
	const { t } = useTranslation();
	const barRef = useRef<HTMLDivElement>(null);
	const [measuredWidth, setMeasuredWidth] = useState(0);

	useEffect(() => {
		if (!isVisible) return;
		const element = barRef.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			if (entry) setMeasuredWidth(Math.round(entry.contentRect.width));
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [isVisible]);

	const fallbackCap = hasCrew ? DETAILS_CREW_DEFAULT_VISIBLE_TABS : DETAILS_DEFAULT_VISIBLE_TABS;
	const capacityWithoutMore =
		measuredWidth > 0
			? Math.max(2, Math.floor(Math.max(0, measuredWidth - ADD_PANEL_RESERVE_PX) / ESTIMATED_TAB_WIDTH_PX))
			: fallbackCap;
	const needsOverflow = tabs.length > capacityWithoutMore;
	const maxVisible =
		measuredWidth > 0 && needsOverflow
			? Math.max(
					2,
					Math.floor(
						Math.max(0, measuredWidth - ADD_PANEL_RESERVE_PX - MORE_BUTTON_RESERVE_PX) /
							ESTIMATED_TAB_WIDTH_PX,
					),
				)
			: capacityWithoutMore;
	const { visible, overflow } = partitionDetailsTabs(tabs, activeView, maxVisible);
	const hasHiddenBadge = launcherTabs.some((item) => item.badge && !item.isOpen);

	const selectAdjacentTab = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const total = visible.length;
		if (total === 0) return;
		let nextIndex: number;
		switch (event.key) {
			case "ArrowLeft":
				nextIndex = (index - 1 + total) % total;
				break;
			case "ArrowRight":
				nextIndex = (index + 1) % total;
				break;
			case "Home":
				nextIndex = 0;
				break;
			case "End":
				nextIndex = total - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		onViewChange(visible[nextIndex]!.id);
		event.currentTarget
			.closest('[role="tablist"]')
			?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
			.item(nextIndex)
			?.focus();
	};

	return (
		<div
			className="session-inspector__topbar shrink-0"
			data-shell-details-topbar="true"
			data-testid="details-topbar"
			ref={barRef}
		>
			{isVisible ? (
				<>
					<div
						aria-label={t("shell.details.aria")}
						className="flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-hidden"
						role="tablist"
					>
						{visible.map((tab, index) => {
							const selected = activeView === tab.id;
							return (
								<button
									aria-selected={selected}
									className={cn(
										"text-control outline-none transition-colors focus-visible:rounded-(--radius-control) focus-visible:ring-2 focus-visible:ring-ring/60",
										selected
											? "font-medium text-foreground"
											: "text-muted-foreground hover:text-foreground",
									)}
									data-active={selected || undefined}
									data-shell-details-tab="true"
									data-testid={`inspector-tab-${tab.id}`}
									key={tab.id}
									onClick={() => onViewChange(tab.id)}
									onKeyDown={(event) => selectAdjacentTab(event, index)}
									role="tab"
									tabIndex={selected ? 0 : -1}
									type="button"
								>
									<span>{tab.label}</span>
									{tab.failingDot ? (
										<span
											aria-label={t("shell.details.checks.failedDotLabel")}
											className="inline-flex size-dot-sm shrink-0 rounded-full bg-error"
											data-testid="details-checks-failed-dot"
											role="img"
										/>
									) : tab.badge ? (
										<span
											aria-hidden="true"
											className="inline-flex size-dot-sm shrink-0 rounded-full bg-primary"
											data-testid="browser-unseen-indicator"
										/>
									) : null}
								</button>
							);
						})}

						{overflow.length > 0 ? (
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<button
										aria-label={t("shell.details.moreAria")}
										className="inline-flex h-7 shrink-0 items-center gap-1 rounded-(--radius-control) px-2 text-control text-muted-foreground outline-none hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
										data-testid="details-more-tabs"
										type="button"
									>
										<span>{t("shell.details.more")}</span>
										<ChevronDown aria-hidden="true" className="size-icon-xs" />
									</button>
								</DropdownMenuTrigger>
								<DropdownMenuContent
									align="start"
									aria-label={t("shell.details.moreAria")}
									className="min-w-44"
									data-browser-native-overlay="true"
									data-testid="details-more-tabs-menu"
								>
									{overflow.map((tab) => (
										<DropdownMenuItem
											data-testid={`details-overflow-tab-${tab.id}`}
											key={tab.id}
											onSelect={() => onViewChange(tab.id)}
										>
											<span className="truncate">{tab.label}</span>
											{tab.failingDot ? (
												<span
													aria-hidden="true"
													className="ml-auto inline-flex size-dot-sm shrink-0 rounded-full bg-error"
												/>
											) : tab.badge ? (
												<span
													aria-hidden="true"
													className="ml-auto inline-flex size-dot-sm shrink-0 rounded-full bg-primary"
												/>
											) : null}
										</DropdownMenuItem>
									))}
								</DropdownMenuContent>
							</DropdownMenu>
						) : null}
					</div>

					{launcherTabs.length > 0 ? (
						<DropdownMenu onOpenChange={onTabMenuOpenChange} open={tabMenuOpen}>
							<DropdownMenuTrigger asChild>
								<button
									aria-label={t("shell.details.addPanel")}
									className="inline-flex h-7 shrink-0 items-center gap-1 rounded-(--radius-control) px-2 text-xs text-muted-foreground outline-none hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
									data-testid="inspector-add-tab"
									type="button"
								>
									<Plus aria-hidden="true" className="size-icon-xs" />
									<span>{t("shell.details.addPanel")}</span>
									{hasHiddenBadge ? (
										<span
											aria-hidden="true"
											className="inline-flex size-dot-sm shrink-0 rounded-full bg-primary"
											data-testid="browser-unseen-indicator"
										/>
									) : null}
								</button>
							</DropdownMenuTrigger>
							<DropdownMenuContent
								align="end"
								aria-label={t("shell.details.addPanel")}
								className="min-w-52"
								data-browser-native-overlay="true"
								data-testid="inspector-tab-menu"
							>
								{launcherTabs.map((item) => (
									<DropdownMenuItem
										data-testid={`inspector-launcher-item-${item.id}`}
										key={item.id}
										onSelect={() => onOpenLauncherTab(item.id)}
									>
										<span className="inline-flex size-icon-sm shrink-0 items-center justify-center [&_svg]:size-icon-sm">
											{item.icon}
										</span>
										<span className="truncate">{item.label}</span>
										{item.badge ? (
											<span
												aria-hidden="true"
												className="inline-flex size-dot-sm shrink-0 rounded-full bg-primary"
											/>
										) : null}
										{item.shortcut || item.count ? (
											<DropdownMenuShortcut className="inline-flex items-center gap-2">
												{item.count ? (
													<span className="tabular-nums">
														{item.count > 99 ? "99+" : item.count}
													</span>
												) : null}
												{item.shortcut ? <span>{item.shortcut}</span> : null}
											</DropdownMenuShortcut>
										) : null}
									</DropdownMenuItem>
								))}
							</DropdownMenuContent>
						</DropdownMenu>
					) : null}
				</>
			) : null}
		</div>
	);
}
