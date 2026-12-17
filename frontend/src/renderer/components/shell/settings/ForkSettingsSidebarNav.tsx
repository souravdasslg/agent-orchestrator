import { ArrowLeft, Search, X } from "@/components/app-icons";
import {
	Fragment,
	type KeyboardEvent as ReactKeyboardEvent,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import { IS_DEV } from "../../../lib/is-dev";
import { isMacPlatform, isWindowsPlatform } from "../../../lib/platform";
import { windowMaterialSupported } from "../../../lib/shell/window-material";
import { useSettings } from "../../../hooks/useSettings";
import { useUiStore } from "../../../stores/ui-store";
import type { UpdateStatus } from "../../../../main/update-settings";
import type { useSettingsPage } from "../../SettingsDialog";
import { SidebarUpdateRow } from "../../SidebarUpdate";
import { Pressable } from "../../ui/pressable";
import { useSidebar } from "../../ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip";
import { useForkSettingsStore } from "./fork-settings-store";
import {
	FORK_SETTINGS_SECTIONS,
	forkSettingsSectionLabel,
	searchForkSettings,
	type ForkSettingsSearchHit,
} from "./settings-model";
import { useAppVersion, useForkSettingsSummaries } from "./use-fork-settings-summaries";
import "./fork-settings.css";

function HighlightedText({ text, query }: { text: string; query: string }) {
	const needle = query.trim().split(/\s+/)[0];
	if (!needle) return <>{text}</>;
	const lower = text.toLowerCase();
	const idx = lower.indexOf(needle.toLowerCase());
	if (idx === -1) return <>{text}</>;
	return (
		<>
			{text.slice(0, idx)}
			<mark>{text.slice(idx, idx + needle.length)}</mark>
			{text.slice(idx + needle.length)}
		</>
	);
}

export function ForkSettingsSidebarNav({
	layer,
	collapsed = false,
}: {
	layer: NonNullable<ReturnType<typeof useSettingsPage>>;
	collapsed?: boolean;
}) {
	const { t } = useTranslation();
	const { setOpen } = useSidebar();
	const activeSection = useForkSettingsStore((s) => s.activeSection);
	const selectSection = useForkSettingsStore((s) => s.selectSection);
	const developerMode = useUiStore((s) => s.developerMode);
	const { settings } = useSettings();
	const { summaries, searchValues } = useForkSettingsSummaries();
	const mac = isMacPlatform();
	const windows = isWindowsPlatform();
	const inputRef = useRef<HTMLInputElement>(null);
	const listId = useId();
	const [selectedIndex, setSelectedIndex] = useState(0);

	const query = layer.searchQuery;
	const setQuery = layer.setSearchQuery;
	const searching = query.trim() !== "";

	const groups = useMemo(
		() =>
			searching
				? searchForkSettings(t, query, {
						developerMode,
						commitAttribution: Boolean(settings?.commitAttribution),
						windowMaterialSupported: windowMaterialSupported(),
						mac,
						windows,
						isDev: IS_DEV,
						values: searchValues,
					})
				: [],
		[searching, t, query, developerMode, settings?.commitAttribution, mac, windows, searchValues],
	);

	const flatHits = useMemo(() => groups.flatMap((group) => group.hits), [groups]);
	const boundedIndex = flatHits.length > 0 ? Math.min(selectedIndex, flatHits.length - 1) : -1;

	useEffect(() => {
		setSelectedIndex(0);
	}, [query]);

	const pickHit = (hit: ForkSettingsSearchHit) => {
		selectSection(hit.section, {
			focus: hit.focus,
			labsSubview: hit.labsSubview ?? null,
		});
		setQuery("");
	};

	const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.nativeEvent.isComposing) return;
		if ((event.key === "ArrowDown" || event.key === "ArrowUp") && flatHits.length > 0) {
			event.preventDefault();
			setSelectedIndex((current) => (current + (event.key === "ArrowDown" ? 1 : -1) + flatHits.length) % flatHits.length);
		} else if (event.key === "Enter" && boundedIndex >= 0) {
			event.preventDefault();
			const hit = flatHits[boundedIndex];
			if (hit) pickHit(hit);
		}
	};

	if (collapsed) {
		return (
			<div className="flex flex-1 flex-col items-center gap-1 px-1.5 py-2" data-sidebar-settings-nav="">
				<Tooltip>
					<TooltipTrigger asChild>
						<Pressable
							aria-label={t("settings.bhq.back")}
							className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
							data-testid="fork-settings-back"
							onClick={layer.close}
							type="button"
						>
							<ArrowLeft aria-hidden="true" className="size-icon-sm" />
						</Pressable>
					</TooltipTrigger>
					<TooltipContent side="right">{t("settings.bhq.back")}</TooltipContent>
				</Tooltip>
				<Tooltip>
					<TooltipTrigger asChild>
						<Pressable
							aria-label={t("settings.bhq.findPlaceholder")}
							className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
							onClick={() => {
								setOpen(true);
								requestAnimationFrame(() => inputRef.current?.focus());
							}}
							type="button"
						>
							<Search aria-hidden="true" className="size-icon-sm" />
						</Pressable>
					</TooltipTrigger>
					<TooltipContent side="right">{t("settings.bhq.findPlaceholder")}</TooltipContent>
				</Tooltip>
				<nav aria-label={t("settings.navSectionsAria")} className="flex flex-col items-center gap-1 pt-1">
					{FORK_SETTINGS_SECTIONS.map((section) => {
						const Icon = section.icon;
						const label = forkSettingsSectionLabel(section.id, t, mac);
						const active = activeSection === section.id;
						return (
							<Tooltip key={section.id}>
								<TooltipTrigger asChild>
									<Pressable
										aria-current={active ? "page" : undefined}
										aria-label={label}
										className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground data-[active=true]:text-foreground"
										data-active={active}
										data-ao-target={section.aoTarget}
										data-settings-section={section.id}
										onClick={() => selectSection(section.id, { labsSubview: null })}
										type="button"
									>
										<Icon aria-hidden="true" className="size-icon-sm" />
									</Pressable>
								</TooltipTrigger>
								<TooltipContent side="right">{label}</TooltipContent>
							</Tooltip>
						);
					})}
				</nav>
			</div>
		);
	}

	let hitCounter = -1;

	return (
		<div className="bhq-settings-side" data-sidebar-settings-nav="" data-testid="fork-settings-sidebar">
			<Pressable
				aria-label={t("settings.bhq.back")}
				className="bhq-settings-back"
				data-testid="fork-settings-back"
				onClick={layer.close}
				type="button"
			>
				<ArrowLeft aria-hidden="true" className="size-icon-sm shrink-0" />
				<span>{t("settings.bhq.back")}</span>
				<kbd className="bhq-settings-kbd">{"esc"}</kbd>
			</Pressable>

			<div className="bhq-settings-search-box">
				<div className="bhq-settings-search-input">
					<Search aria-hidden="true" className="size-icon-xs shrink-0 text-muted-foreground" />
					<input
						ref={inputRef}
						aria-activedescendant={searching && boundedIndex >= 0 ? `${listId}-${boundedIndex}` : undefined}
						aria-autocomplete="list"
						aria-controls={searching ? listId : undefined}
						aria-expanded={searching}
						aria-label={t("settings.bhq.findPlaceholder")}
						data-field="search"
						data-testid="fork-settings-search"
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={onSearchKeyDown}
						placeholder={t("settings.bhq.findPlaceholder")}
						role="combobox"
						spellCheck={false}
						type="search"
						value={query}
					/>
					{searching ? (
						<span className="bhq-settings-kbd" data-testid="fork-settings-find-count">
							{t("settings.bhq.findCount", { count: flatHits.length })}
						</span>
					) : null}
					{searching ? (
						<Pressable
							aria-label={t("settings.bhq.findClear")}
							className="text-muted-foreground hover:text-foreground"
							onClick={() => setQuery("")}
							type="button"
						>
							<X aria-hidden="true" className="size-icon-xs" />
						</Pressable>
					) : null}
				</div>
			</div>

			{searching ? (
				<div
					aria-label={t("settings.searchResultsAria")}
					className="bhq-settings-find-list"
					data-testid="fork-settings-search-results"
					id={listId}
					role="listbox"
				>
					{groups.length === 0 ? (
						<p className="px-2.5 py-2 text-control text-muted-foreground" role="status">
							{t("settings.bhq.findEmpty")}
						</p>
					) : (
						<>
							{groups.map((group) => {
								const GroupIcon = group.icon;
								return (
									<Fragment key={group.section}>
										<div className="bhq-settings-find-group">
											<GroupIcon aria-hidden="true" className="size-icon-xs shrink-0 text-muted-foreground" />
											<strong>{group.label}</strong>
											<span className="bhq-settings-find-group-count">{group.hits.length}</span>
										</div>
										{group.hits.map((hit) => {
											hitCounter += 1;
											const index = hitCounter;
											const selected = index === boundedIndex;
											return (
												<Pressable
													key={`${hit.section}:${hit.id}`}
													aria-selected={selected}
													className="bhq-settings-find-hit"
													data-selected={selected}
													id={`${listId}-${index}`}
													onClick={() => pickHit(hit)}
													onMouseDown={(event) => event.preventDefault()}
													onMouseEnter={() => setSelectedIndex(index)}
													role="option"
													tabIndex={-1}
													type="button"
												>
													<span className="min-w-0 flex-1">
														<span className="block truncate text-control font-medium text-foreground">
															<HighlightedText text={hit.title} query={query} />
														</span>
														<span className="block truncate text-caption text-muted-foreground">
															<HighlightedText text={hit.subtitle} query={query} />
														</span>
													</span>
													{hit.value ? (
														<span className="shrink-0 font-mono text-caption text-muted-foreground">
															{hit.value}
														</span>
													) : null}
													{selected ? <kbd className="bhq-settings-kcap">↵</kbd> : null}
												</Pressable>
											);
										})}
									</Fragment>
								);
							})}
							<div className="bhq-settings-find-footer">
								<span>
									<kbd className="bhq-settings-kcap">↑</kbd>
									<kbd className="bhq-settings-kcap">↓</kbd>
									{t("settings.bhq.findMove")}
								</span>
								<span>
									<kbd className="bhq-settings-kcap">↵</kbd>
									{t("settings.bhq.findOpen")}
								</span>
								<span>
									<kbd className="bhq-settings-kcap">{"esc"}</kbd>
									{t("settings.bhq.findClear")}
								</span>
							</div>
						</>
					)}
				</div>
			) : (
				<nav aria-label={t("settings.navSectionsAria")} className="bhq-settings-nav">
					{FORK_SETTINGS_SECTIONS.map((section) => {
						const Icon = section.icon;
						const label = forkSettingsSectionLabel(section.id, t, mac);
						const active = activeSection === section.id;
						const summary = summaries[section.id];
						const summaryId = summary ? `${listId}-sum-${section.id}` : undefined;
						return (
							<Pressable
								key={section.id}
								aria-current={active ? "page" : undefined}
								aria-describedby={summaryId}
								aria-label={label}
								className="bhq-settings-nv"
								data-active={active}
								data-ao-target={section.aoTarget}
								data-settings-section={section.id}
								onClick={() => selectSection(section.id, { labsSubview: null })}
								type="button"
							>
								<Icon aria-hidden="true" className="bhq-settings-nv-ic size-icon-sm" />
								<span className="bhq-settings-nv-label">{label}</span>
								{summary ? (
									<span className="bhq-settings-nv-summary" id={summaryId}>
										{summary}
									</span>
								) : null}
							</Pressable>
						);
					})}
				</nav>
			)}
		</div>
	);
}

export function ForkSettingsSidebarFooter({
	status,
	onRequestInstall,
}: {
	status: UpdateStatus;
	onRequestInstall: () => void;
}) {
	const { t } = useTranslation();
	const version = useAppVersion();
	return (
		<div className="flex flex-col gap-1">
			<SidebarUpdateRow status={status} onRequestInstall={onRequestInstall} tabIndex={0} />
			<div className="bhq-settings-side-footer" data-testid="fork-settings-footer">
				<span>{t("settings.bhq.footerBrand")}</span>
				{version ? <strong>{version}</strong> : null}
			</div>
		</div>
	);
}
