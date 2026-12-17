import { MessageSquare, Terminal } from "@/components/app-icons";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TerminalShellKind } from "../../../../../shared/ui-locale";
import {
	useSettings,
	useUpdateSessionInterface,
	useUpdateSessionRetention,
	useUpdateSkillSharing,
	useUpdateVersionRefresh,
} from "../../../../hooks/useSettings";
import { checkTerminalShellPath, useTerminalShells } from "../../../../hooks/useTerminalShells";
import { isMacPlatform, isWindowsPlatform } from "../../../../lib/platform";
import type { TerminalClickMode } from "../../../../lib/terminal-mouse";
import { cn } from "../../../../lib/utils";
import { useSoundNotificationsStore } from "../../../../stores/sound-notifications-store";
import { useTerminalShellStore } from "../../../../stores/terminal-shell-store";
import { useUiStore, type ChatFollowUpMode, type ChatSendKeyMode } from "../../../../stores/ui-store";
import type { SessionMode } from "../../../../types/workspace";
import { BridgePanel } from "../../../fork/BridgePanel";
import { SettingsOptionMenu, type SettingsOption } from "../../../settings/SettingsOptionMenu";
import { SettingsInlineInput } from "../../../settings/SettingsRow";
import { Switch } from "../../../ui/switch";

const SESSION_RETENTION_DAYS = [7, 30, 90];
const WINDOWS_SHELL_KINDS = ["pwsh", "powershell", "cmd", "git-bash", "wsl"] as const;
const DETECTED_SHELL_PREFIX = "path:";

type ShellOption = SettingsOption<string> & { path?: string };

export function SessionsAndChatSection() {
	const { t } = useTranslation();
	const { settings, isLoading, error: settingsError } = useSettings();
	const sessionInterface = useUpdateSessionInterface();
	const versionRefresh = useUpdateVersionRefresh();
	const skillSharing = useUpdateSkillSharing();
	const sessionRetention = useUpdateSessionRetention();

	const chatSendKeyMode = useUiStore((s) => s.chatSendKeyMode);
	const setChatSendKeyMode = useUiStore((s) => s.setChatSendKeyMode);
	const chatFollowUpMode = useUiStore((s) => s.chatFollowUpMode);
	const setChatFollowUpMode = useUiStore((s) => s.setChatFollowUpMode);
	const terminalCopyOnSelect = useUiStore((s) => s.terminalCopyOnSelect);
	const setTerminalCopyOnSelect = useUiStore((s) => s.setTerminalCopyOnSelect);
	const terminalClickMode = useUiStore((s) => s.terminalClickMode);
	const setTerminalClickMode = useUiStore((s) => s.setTerminalClickMode);
	const navigationGestures = useUiStore((s) => s.navigationGestures);
	const setNavigationGestures = useUiStore((s) => s.setNavigationGestures);

	const soundEnabled = useSoundNotificationsStore((s) => s.enabled);
	const setSoundEnabled = useSoundNotificationsStore((s) => s.setEnabled);
	const soundSaving = useSoundNotificationsStore((s) => s.saving);
	const soundError = useSoundNotificationsStore((s) => s.saveError);

	const shellPref = useTerminalShellStore((s) => s.preference);
	const loadShell = useTerminalShellStore((s) => s.load);
	const setShellPref = useTerminalShellStore((s) => s.setPreference);
	const shellSaving = useTerminalShellStore((s) => s.saving);
	const shellSaveError = useTerminalShellStore((s) => s.saveError);
	const { data: shellCatalog } = useTerminalShells();
	const windows = isWindowsPlatform();
	const mac = isMacPlatform();

	const [customOpen, setCustomOpen] = useState(false);
	const [customPath, setCustomPath] = useState(shellPref.path ?? "");
	const [pathError, setPathError] = useState(false);
	const [checking, setChecking] = useState(false);

	useEffect(() => {
		void loadShell();
	}, [loadShell]);

	useEffect(() => {
		setCustomPath(shellPref.path ?? "");
	}, [shellPref.path]);

	const windowsLabels: Record<string, string> = {
		pwsh: t("settings.terminalShell.pwsh"),
		powershell: t("settings.terminalShell.windowsPowerShell"),
		cmd: t("settings.terminalShell.cmd"),
		"git-bash": t("settings.terminalShell.gitBash"),
		wsl: t("settings.terminalShell.wsl"),
	};

	const detected = shellCatalog?.shells ?? [];
	const shellOptions: ShellOption[] = [
		{ value: "auto", label: t("settings.terminalShell.auto"), path: shellCatalog?.default.path },
	];
	if (windows) {
		for (const kind of WINDOWS_SHELL_KINDS) {
			const shell = detected.find((item) => item.id === kind);
			if (shell || !shellCatalog || shellPref.kind === kind) {
				shellOptions.push({ value: kind, label: windowsLabels[kind], path: shell?.path });
			}
		}
	} else {
		for (const shell of detected) {
			shellOptions.push({ value: DETECTED_SHELL_PREFIX + shell.path, label: shell.name, path: shell.path });
		}
	}
	shellOptions.push({ value: "custom", label: t("settings.terminalShell.custom") });

	let selectedShell: string = shellPref.kind;
	if (customOpen) selectedShell = "custom";
	else if (
		shellPref.kind === "custom" &&
		shellPref.path &&
		shellOptions.some((option) => option.value === DETECTED_SHELL_PREFIX + shellPref.path)
	) {
		selectedShell = DETECTED_SHELL_PREFIX + shellPref.path;
	}
	if (!shellOptions.some((option) => option.value === selectedShell)) {
		shellOptions.splice(shellOptions.length - 1, 0, {
			value: selectedShell,
			label: windowsLabels[selectedShell] ?? selectedShell,
		});
	}

	const chooseShell = (value: string) => {
		setPathError(false);
		if (value === "custom") {
			setCustomOpen(true);
			setCustomPath(shellPref.path ?? "");
			return;
		}
		setCustomOpen(false);
		if (value.startsWith(DETECTED_SHELL_PREFIX)) {
			void setShellPref({ kind: "custom", path: value.slice(DETECTED_SHELL_PREFIX.length) });
			return;
		}
		void setShellPref({ kind: value as TerminalShellKind });
	};

	const commitCustomPath = async (value: string) => {
		const trimmed = value.trim();
		if (!trimmed || (shellPref.kind === "custom" && trimmed === shellPref.path)) {
			setCustomPath(shellPref.path ?? "");
			setPathError(false);
			return;
		}
		setChecking(true);
		try {
			const result = await checkTerminalShellPath(trimmed);
			setPathError(!result.executable);
			if (result.executable) await setShellPref({ kind: "custom", path: trimmed });
		} catch {
			setPathError(true);
		} finally {
			setChecking(false);
		}
	};

	const chatAvailable = (settings?.chatHarnesses.length ?? 0) > 0;
	const defaultMode: SessionMode = settings?.defaultSessionMode ?? "tui";
	const defaultModeNote =
		sessionInterface.error ??
		settingsError ??
		(!chatAvailable ? t("settings.sessionInterface.unavailable") : t("settings.bhq.sessions.defaultViewDesc"));
	const defaultModeFailed = Boolean(sessionInterface.error || settingsError);

	const retentionDays = settings?.sessionRetentionDays;
	const retentionChoices =
		retentionDays === undefined
			? SESSION_RETENTION_DAYS
			: SESSION_RETENTION_DAYS.includes(retentionDays) || retentionDays === 0
				? SESSION_RETENTION_DAYS
				: [...SESSION_RETENTION_DAYS, retentionDays].sort((a, b) => a - b);
	const retentionOptions: SettingsOption<string>[] = [
		{ value: "0", label: t("settings.sessionRetention.never") },
		...retentionChoices.map((choice) => ({
			value: String(choice),
			label: t("settings.sessionRetention.afterDays", { days: choice }),
		})),
	];

	const sendKeyOptions: SettingsOption<ChatSendKeyMode>[] = [
		{ value: "enter", label: t("settings.chatSendKey.enter") },
		{ value: "mod-enter", label: t("settings.chatSendKey.modEnter") },
	];

	const clickOptions: SettingsOption<TerminalClickMode>[] = [
		{ value: "app", label: t("settings.terminalClicks.app") },
		{ value: "select", label: t("settings.terminalClicks.select") },
	];

	const followUpOptions: ReadonlyArray<{ value: ChatFollowUpMode; label: string }> = [
		{ value: "queue", label: t("settings.bhq.sessions.queue") },
		{ value: "steer", label: t("settings.bhq.sessions.steer") },
	];

	const selectedShellLabel =
		shellOptions.find((option) => option.value === selectedShell)?.label.toLowerCase() ?? "auto";
	const defaultViewLabel =
		defaultMode === "chat" ? t("settings.sessionInterface.chat") : t("settings.sessionInterface.terminal");
	const sendKeyGlyph = chatSendKeyMode === "enter" ? "↵" : mac ? "⌘↵" : "Ctrl+↵";
	const followUpLabel =
		chatFollowUpMode === "queue" ? t("settings.bhq.sessions.queue") : t("settings.bhq.sessions.steer");
	const readout = [
		t("settings.bhq.summary.sessions", { view: defaultViewLabel, key: sendKeyGlyph }).toLowerCase(),
		followUpLabel.toLowerCase(),
		selectedShellLabel,
	].join(" · ");

	return (
		<section aria-labelledby="fork-settings-sessions-heading" data-testid="fork-settings-section-sessions">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-sessions-heading">{t("settings.bhq.nav.sessions")}</h1>
					<p data-bhq-readout="">{readout}</p>
				</div>
			</header>

			<div className="bhq-settings-cols">
				<div>
					<div className="bhq-settings-gh" data-first="true">
						<div data-bhq-section-label="">{t("settings.bhq.sessions.groupStarting")}</div>
					</div>
					<BridgePanel faceClassName="bhq-settings-list-face">
						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.bhq.sessions.defaultView")}</div>
								<div
									className={cn("bhq-settings-rw-sub", defaultModeFailed && "text-error")}
									role={defaultModeFailed ? "alert" : undefined}
								>
									{defaultModeNote}
								</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<div
									aria-label={t("settings.bhq.sessions.defaultView")}
									className="bhq-settings-seg"
									role="radiogroup"
								>
									<button
										aria-checked={defaultMode === "chat"}
										className="bhq-settings-seg-btn"
										disabled={isLoading || sessionInterface.saving || !chatAvailable}
										onClick={() => sessionInterface.update("chat")}
										role="radio"
										type="button"
									>
										<MessageSquare aria-hidden="true" className="size-icon-xs shrink-0" />
										<span>{t("settings.sessionInterface.chat")}</span>
									</button>
									<button
										aria-checked={defaultMode === "tui"}
										className="bhq-settings-seg-btn"
										disabled={isLoading || sessionInterface.saving || !chatAvailable}
										onClick={() => sessionInterface.update("tui")}
										role="radio"
										type="button"
									>
										<Terminal aria-hidden="true" className="size-icon-xs shrink-0" />
										<span>{t("settings.sessionInterface.terminal")}</span>
									</button>
								</div>
							</div>
						</div>

						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.versionRefresh.label")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.versionRefresh.description")}</div>
								{versionRefresh.error ? (
									<div className="bhq-settings-rw-sub text-error" role="alert">
										{versionRefresh.error}
									</div>
								) : null}
							</div>
							<div className="bhq-settings-rw-ctl">
								<Switch
									aria-label={t("settings.versionRefresh.label")}
									checked={settings?.versionRefresh ?? false}
									disabled={isLoading || versionRefresh.saving || !settings}
									onCheckedChange={versionRefresh.update}
								/>
							</div>
						</div>

						{settings?.skillSharing !== undefined ? (
							<div className="settings-row-bar bhq-settings-rw">
								<div className="bhq-settings-rw-copy">
									<div className="bhq-settings-rw-title">{t("settings.skillSharing.label")}</div>
									<div
										className={cn("bhq-settings-rw-sub", skillSharing.error && "text-error")}
										role={skillSharing.error ? "alert" : undefined}
									>
										{skillSharing.error
											? t("settings.skillSharing.saveFailed")
											: t("settings.skillSharing.description")}
									</div>
								</div>
								<div className="bhq-settings-rw-ctl">
									<Switch
										aria-label={t("settings.skillSharing.label")}
										checked={settings.skillSharing}
										disabled={skillSharing.saving}
										onCheckedChange={skillSharing.update}
									/>
								</div>
							</div>
						) : null}

						{retentionDays !== undefined ? (
							<div className="settings-row-bar bhq-settings-rw">
								<div className="bhq-settings-rw-copy">
									<div className="bhq-settings-rw-title">{t("settings.sessionRetention.label")}</div>
									<div
										className={cn("bhq-settings-rw-sub", sessionRetention.error && "text-error")}
										role={sessionRetention.error ? "alert" : undefined}
									>
										{sessionRetention.error ?? t("settings.sessionRetention.description")}
									</div>
								</div>
								<div className="bhq-settings-rw-ctl">
									<SettingsOptionMenu
										aria-label={t("settings.sessionRetention.label")}
										disabled={isLoading || sessionRetention.saving}
										onChange={(next) => sessionRetention.update(Number(next))}
										options={retentionOptions}
										value={String(retentionDays)}
									/>
								</div>
							</div>
						) : null}
					</BridgePanel>

					<div className="bhq-settings-gh">
						<div data-bhq-section-label="">{t("settings.bhq.sessions.groupTalking")}</div>
					</div>
					<BridgePanel faceClassName="bhq-settings-list-face">
						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.bhq.sessions.sendKey")}</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<SettingsOptionMenu
									aria-label={t("settings.bhq.sessions.sendKey")}
									onChange={setChatSendKeyMode}
									options={sendKeyOptions}
									value={chatSendKeyMode}
								/>
							</div>
						</div>

						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.bhq.sessions.typingWhileWorks")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.bhq.sessions.typingWhileWorksDesc")}</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<div
									aria-label={t("settings.bhq.sessions.typingWhileWorks")}
									className="bhq-settings-seg"
									role="radiogroup"
								>
									{followUpOptions.map(({ value, label }) => (
										<button
											key={value}
											aria-checked={chatFollowUpMode === value}
											className="bhq-settings-seg-btn"
											onClick={() => setChatFollowUpMode(value)}
											role="radio"
											type="button"
										>
											{label}
										</button>
									))}
								</div>
							</div>
						</div>
					</BridgePanel>
				</div>

				<div>
					<div className="bhq-settings-gh" data-first="true">
						<div data-bhq-section-label="">{t("settings.bhq.sessions.groupTerminal")}</div>
					</div>
					<BridgePanel faceClassName="bhq-settings-list-face">
						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.terminalShell.label")}</div>
								<div
									className={cn("bhq-settings-rw-sub", shellSaveError && "text-error")}
									role={shellSaveError ? "alert" : undefined}
								>
									{shellSaveError ? t("settings.terminalShell.saveFailed") : t("settings.terminalShell.hint")}
								</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<SettingsOptionMenu
									aria-label={t("settings.terminalShell.label")}
									disabled={shellSaving}
									menuClassName="max-w-[28rem]"
									onChange={chooseShell}
									options={shellOptions}
									renderMenuItem={(option: ShellOption) => (
										<span className="flex min-w-0 flex-1 items-baseline gap-3">
											<span className="shrink-0">{option.label}</span>
											{option.path ? (
												<span className="ml-auto min-w-0 truncate font-mono text-xs text-muted-foreground" title={option.path}>
													{option.path}
												</span>
											) : null}
										</span>
									)}
									value={selectedShell}
								/>
							</div>
						</div>

						{selectedShell === "custom" ? (
							<div className="settings-row-bar bhq-settings-rw">
								<div className="bhq-settings-rw-copy">
									<div className="bhq-settings-rw-title">{t("settings.terminalShell.customPath")}</div>
									{pathError ? (
										<div className="bhq-settings-rw-sub text-error" role="alert">
											{t("settings.terminalShell.notExecutable")}
										</div>
									) : null}
								</div>
								<div className="bhq-settings-rw-ctl">
									<SettingsInlineInput
										id="fork-terminal-shell-custom-path"
										label={t("settings.terminalShell.customPath")}
										onCancel={() => setCustomPath(shellPref.path ?? "")}
										onChange={(next) => {
											setCustomPath(next);
											setPathError(false);
										}}
										onCommit={(path) => void commitCustomPath(path)}
										placeholder={
											checking
												? t("settings.terminalShell.checking")
												: windows
													? t("settings.terminalShell.customPathPlaceholder")
													: t("settings.terminalShell.customPathPlaceholderUnix")
										}
										value={customPath}
									/>
								</div>
							</div>
						) : null}

						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.terminalCopyOnSelect")}</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<Switch
									aria-label={t("settings.terminalCopyOnSelect")}
									checked={terminalCopyOnSelect}
									onCheckedChange={setTerminalCopyOnSelect}
								/>
							</div>
						</div>

						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.terminalClicks")}</div>
								<div className="bhq-settings-rw-sub">
									{mac ? t("settings.terminalClicks.description.mac") : t("settings.terminalClicks.description.other")}
								</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<SettingsOptionMenu
									aria-label={t("settings.terminalClicks")}
									onChange={setTerminalClickMode}
									options={clickOptions}
									value={terminalClickMode}
								/>
							</div>
						</div>
					</BridgePanel>

					<div className="bhq-settings-gh">
						<div data-bhq-section-label="">{t("settings.bhq.sessions.groupHeadsUp")}</div>
						<div className="bhq-settings-gr">
							{soundEnabled ? t("settings.bhq.sessions.soundOn") : t("settings.bhq.sessions.soundOff")}
						</div>
					</div>
					<BridgePanel faceClassName="bhq-settings-list-face">
						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.bhq.sessions.playSound")}</div>
								<div
									className={cn("bhq-settings-rw-sub", soundError && "text-error")}
									role={soundError ? "alert" : undefined}
								>
									{soundError ? t("settings.soundNotifications.saveFailed") : t("settings.bhq.sessions.playSoundDesc")}
								</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<Switch
									aria-label={t("settings.bhq.sessions.playSound")}
									checked={soundEnabled}
									disabled={soundSaving}
									onCheckedChange={(next) => {
										void setSoundEnabled(next);
									}}
								/>
							</div>
						</div>
					</BridgePanel>

					<div className="bhq-settings-gh">
						<div data-bhq-section-label="">{t("settings.bhq.sessions.groupNavigation")}</div>
						<div className="bhq-settings-gr">
							{navigationGestures ? t("settings.bhq.sessions.gesturesOn") : t("settings.bhq.sessions.gesturesOff")}
						</div>
					</div>
					<BridgePanel faceClassName="bhq-settings-list-face">
						<div className="settings-row-bar bhq-settings-rw">
							<div className="bhq-settings-rw-copy">
								<div className="bhq-settings-rw-title">{t("settings.navigationGestures")}</div>
								<div className="bhq-settings-rw-sub">{t("settings.navigationGesturesHint")}</div>
							</div>
							<div className="bhq-settings-rw-ctl">
								<Switch
									aria-label={t("settings.navigationGestures")}
									checked={navigationGestures}
									onCheckedChange={setNavigationGestures}
								/>
							</div>
						</div>
					</BridgePanel>
				</div>
			</div>
		</section>
	);
}
