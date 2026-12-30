# Fork hooks in upstream files

Every upstream-owned file modified on this fork is registered here. `scripts/fork/hook-surface.mjs` fails if any upstream file differs from the merge base without an entry in this table.

| File | Purpose | Lines |
|---|---|---|
| `.github/workflows/build-artifacts.yml` | Use Bun 1.5 instead of npm for desktop artifact builds | +9/-8 |
| `.github/workflows/deploy-docs.yml` | Use Bun 1.5 instead of npm for docs deployment | +4/-6 |
| `.github/workflows/frontend.yml` | Use Bun 1.5 instead of npm across frontend, docs, cloud, and product-ui CI jobs | +58/-81 |
| `.github/workflows/go.yml` | Use Bun 1.5 instead of npm for sqlc and OpenAPI codegen checks | +5/-5 |
| `.github/workflows/host-packages.yml` | Use Bun 1.5 and compiled AOT claude-agent-acp binary for host packages | +10/-10 |
| `.github/workflows/linux-arm64-host.yml` | Use Bun 1.5 and compiled AOT claude-agent-acp binary for Linux arm64 host packages | +13/-13 |
| `.github/workflows/mobile.yml` | Use Bun 1.5 instead of npm for mobile CI checks | +5/-8 |
| `.github/workflows/pr-review-leaderboard.yml` | Guard leaderboard job to upstream repository only | +1/-0 |
| `AGENTS.md` | Point fork screens to `DESIGN-BUILDER-HQ.md` on top of `DESIGN.md` | +19/-18 |
| `CLAUDE.md` | Point fork screens to `DESIGN-BUILDER-HQ.md` on top of `DESIGN.md` | +1/-0 |
| `README.md` | Builder HQ top header and Apache-2.0 upstream credit | +7/-8 |
| `backend/go.mod` | Add gotreesitter dependency for code map | +33/-34 |
| `backend/go.sum` | Checksum for gotreesitter dependency | +81/-83 |
| `backend/internal/access/catalog.go` | Register `crew.list` access entry | +1/-0 |
| `backend/internal/adapters/agent/opencodev2/opencodev2_test.go` | Hide the machine's own OpenCode installs from the version tests | +4/-0 |
| `backend/internal/adapters/chatdriver/claudeacp/driver.go` | Crew read-only session hook and compiled AOT claude-agent-acp binary resolution | +13/-0 |
| `backend/internal/adapters/chatdriver/claudeacp/fork_session.go` | Prefer compiled AOT `claude-agent-acp --ao-fork-session` binary for Claude session forking | +9/-1 |
| `backend/internal/adapters/chatdriver/claudeacp/fork_session_test.go` | Test AOT `claude-agent-acp` fork dispatch and legacy Node fallback | +73/-0 |
| `backend/internal/adapters/chatdriver/opencodev2acp/driver_test.go` | Hide the machine's own OpenCode installs from the wrong-major test | +2/-0 |
| `backend/internal/adapters/chatdriver/persistenthost/host.go` | Upstream fix #10881: stop chat hosts that lost their daemon | +43/-4 |
| `backend/internal/adapters/chatdriver/persistenthost/host_test.go` | Upstream fix #10881: test chat host exit on daemon loss | +118/-0 |
| `backend/internal/adapters/chatdriver/unrealagent/provider.go` | Adapt `ResumeState.InputIDs` and `llm.ItemProvider` reasoning for `unreal-agent` v0.3.1 | +10/-7 |
| `backend/internal/adapters/runtime/tmux/tmux_integration_test.go` | Clean up the environment test's session under the shortened name Create gives it | +2/-2 |
| `backend/internal/cdc/event.go` | Add `crew_updated` CDC event type | +2/-0 |
| `backend/internal/cdc/poller.go` | Upstream fix #9455: publish CDC change bursts without 100ms delay | +22/-3 |
| `backend/internal/cdc/poller_wake_test.go` | Upstream fix #9455: test prompt delivery of back-to-back writes | +71/-0 |
| `backend/internal/cli/root.go` | Register `ao crew` subcommand and Builder HQ root Short/Long text | +8/-3 |
| `backend/internal/cli/serve.go` | Use `fork.Name` in `ao serve` descriptions and banner | +7/-6 |
| `backend/internal/cli/serve_test.go` | Match `fork.Name` in serve lock error assertion | +1/-1 |
| `backend/internal/cli/service.go` | Use `fork.Name` in `ao service` status and unit description | +7/-6 |
| `backend/internal/cli/spawn.go` | Pass `--join-session` flag for crew shared checkouts | +4/-0 |
| `backend/internal/cli/start.go` | Use `fork.Name` in `ao start` descriptions, download and launch messages | +11/-10 |
| `backend/internal/cli/start_test.go` | Match `fork.Name` in start download/open/desktop entry assertions | +5/-5 |
| `backend/internal/daemon/daemon.go` | Wire crew, plans and codemap services into daemon startup | +26/-2 |
| `backend/internal/domain/conversation.go` | Add `ObservedModel` field for provider-reported model and effort separate from user settings | +4/-0 |
| `backend/internal/httpd/api.go` | Mount crew, plans and codemap HTTP routes | +127/-99 |
| `backend/internal/httpd/apispec/openapi.yaml` | Generated OpenAPI spec with fork routes | +18482/-9816 |
| `backend/internal/httpd/apispec/specgen/build.go` | Append crew, planviz and codemap operations to spec generator | +5/-0 |
| `backend/internal/httpd/controllers/conversations.go` | Upstream perf #11040: skip payload conversion for rows already seen by client, plus provider-reported model and effort | +36/-30 |
| `backend/internal/httpd/controllers/dto.go` | Add `JoinSession` field to spawn DTO and provider-reported model fields to the conversation snapshot | +8/-0 |
| `backend/internal/httpd/controllers/sessions.go` | Forward `JoinSession` in session spawn controller | +1/-1 |
| `backend/internal/ports/session.go` | Crew metadata fields on `SpawnConfig` | +7/-0 |
| `backend/internal/service/chat/controller.go` | Hold a crew member's messages during a pause or without the crew pen, keep those messages on Stop, and record the model each turn runs with | +91/-9 |
| `backend/internal/service/chat/excerpt_selection.go` | Upstream fix #9812: support HTML `<br>` line breaks in chat excerpts | +8/-4 |
| `backend/internal/service/chat/excerpt_selection_test.go` | Upstream fix #9812: test HTML `<br>` line breaks in chat excerpts | +2/-0 |
| `backend/internal/service/chat/file_snapshot.go` | Disable file rollback on shared crew checkouts | +7/-1 |
| `backend/internal/service/chat/find_message_text.go` | Allow member-scoped attachment paths | +2/-2 |
| `backend/internal/service/chat/hibernate.go` | Let a crew member sleep with held messages, and keep them when waking it fails | +8/-2 |
| `backend/internal/service/chat/history.go` | Preserve `ReadOnly` across edit, branch switch, and rollback, carry `AO_CREW_READONLY` forward for crew sessions, and ask for the crew pen before an edit | +13/-2 |
| `backend/internal/service/chat/provider_switch.go` | Refuse queued agent switches while the crew job is paused | +5/-0 |
| `backend/internal/service/chat/provisioning_queue.go` | Give a user's message to a starting crew member a client ID, so a paused crew can tell it from an opening prompt | +3/-0 |
| `backend/internal/service/chat/session_fork.go` | Allow member-scoped attachment paths on fork | +1/-1 |
| `backend/internal/service/chat/service.go` | Record provider-reported model and effort, give controllers the crew pen gate, and send held crew messages after a start | +15/-6 |
| `backend/internal/service/chat/steer.go` | Keep crew-paused held turns out of steers, queue automated `SteerOrSend` while paused, and queue a new turn that needs the crew pen | +16/-2 |
| `backend/internal/service/chat/usage_limit.go` | Defer automatic usage-limit retry, without waking the member, while its crew job is paused | +6/-0 |
| `backend/internal/service/report/service.go` | Guard report creation on crew jobs | +3/-0 |
| `backend/internal/service/session/claim_pr.go` | Restrict PR claim to crew captain | +3/-0 |
| `backend/internal/service/session/move.go` | Refuse moving shared crew checkout sessions | +3/-0 |
| `backend/internal/service/usage/collector.go` | Skip git stats when multiple crew sessions share a workspace | +1/-1 |
| `backend/internal/session_manager/chat_cold_switch.go` | Preserve crew read-only posture across cold provider switches | +2/-0 |
| `backend/internal/session_manager/chat_spawn.go` | Apply crew read-only env on chat spawn | +6/-1 |
| `backend/internal/session_manager/chat_spawn_async.go` | Skip setup steps on shared crew join and restore crew seat metadata on spawn retry | +2/-1 |
| `backend/internal/session_manager/chat_spawn_test.go` | Upstream fix #11384: test spawn fallback termination deadline | +62/-22 |
| `backend/internal/session_manager/manager.go` | Validate shared checkout join, crew lifecycle hooks, and upstream fixes #11384/#11936 | +65/-3 |
| `backend/internal/session_manager/provision_test.go` | Upstream fix #11936: test unattended spawn default effort fallback | +84/-0 |
| `backend/internal/session_manager/task_naming.go` | Skip task branch naming when joining a shared crew checkout | +1/-1 |
| `backend/internal/skillassets/using-ao/SKILL.md` | Add the `ao spec` row | +1/-0 |
| `backend/internal/skillassets/using-ao/commands/links.md` | Add the feature spec link | +1/-0 |
| `backend/internal/storage/sqlite/db.go` | Upstream perf #10827: keep two ao.db reader connections instead of eight | +3/-2 |
| `backend/internal/storage/sqlite/gen/conversations.sql.go` | Upstream perf #11044: sqlc queries scoping metadata to returned turns, plus crew-pause queue retention on restart | +94/-42 |
| `backend/internal/storage/sqlite/gen/models.go` | Generated sqlc models for fork tables | +326/-0 |
| `backend/internal/storage/sqlite/migrate_burned_versions_test.go` | Append fork SQLite migrations to shipped ledger | +16/-0 |
| `backend/internal/storage/sqlite/queries/conversations.sql` | Upstream perf #11044: restrict chat page metadata lookups to returned turns, plus keep the queue of a paused or pen-waiting crew member on restart and let it sleep | +39/-5 |
| `backend/internal/storage/sqlite/store/conversation_store.go` | Upstream perf #11044: pass returned turn IDs to metadata lookups, plus clear the reported model on a provider switch | +21/-24 |
| `backend/internal/workspacewatch/watcher.go` | Preserve git metadata directories when custom skip predicates filter worktree paths | +8/-2 |
| `backend/internal/workspacewatch/watcher_test.go` | Test git metadata watch preservation under custom skip predicates | +40/-0 |
| `docs/telemetry.md` | Document `inspector_plan` telemetry surface and the crew error codes | +6/-4 |
| `frontend/acp-runtime/package-lock.json` | Replaced npm lockfile with `frontend/acp-runtime/bun.lock` | +0/-1428 |
| `frontend/assets/mac/en.lproj/InfoPlist.strings` | Set macOS Finder/Dock display name to Builder HQ | +2/-2 |
| `frontend/e2e/chat-composer-text-selection.spec.ts` | Measure the selection contrast on the composer's own colour | +18/-10 |
| `frontend/e2e/chat-scroll-overflow.spec.ts` | Expect the chat markers to stay inside the pane | +9/-5 |
| `frontend/e2e/ci-auto-inject.spec.ts` | Follow the renamed CI switch, which waits for a PR | +32/-9 |
| `frontend/e2e/files-ask-in-chat.spec.ts` | Expect focus on the chat log and wait for the Add to chat button and composer | +40/-22 |
| `frontend/e2e/files-multi-feedback.spec.ts` | Wait for the feedback box to take focus before typing | +1/-0 |
| `frontend/e2e/history-nav.spec.ts` | Use a current preview session and the collapsed sidebar's arrows | +17/-8 |
| `frontend/e2e/multi-pr.spec.ts` | Serve the PR stack through the fake daemon | +16/-13 |
| `frontend/e2e/reviews-tab.spec.ts` | Serve the reviewed PR through the fake daemon | +27/-1 |
| `frontend/e2e/shell-terminal-tabs.spec.ts` | Look for the session tab in the tab strip | +2/-2 |
| `frontend/e2e/smoke-board.spec.ts` | Check the narrow card against its age label | +9/-16 |
| `frontend/e2e/support/fake-bridge.ts` | Stub `theme.setWindowMaterial` on fake desktop bridge for e2e tests | +2/-0 |
| `frontend/e2e/support/fake-terminal-mux.ts` | Call `on…` handlers like a real WebSocket and leave the pane relay's socket out of the terminal's count | +7/-1 |
| `frontend/e2e/terminal-viewport-retention.spec.ts` | Read the scroll position the way xterm 6 keeps it, and run with the shell on too | +144/-98 |
| `frontend/e2e/titlebar-alignment.spec.ts` | Measure the tabs in the frame that paints the collapsed sidebar | +2/-0 |
| `frontend/e2e/titlebar-brand.spec.ts` | Match fork brand label and the current titlebar row in titlebar test | +22/-12 |
| `frontend/e2e/workbench.spec.ts` | Describe the current default workbench | +30/-15 |
| `frontend/forge.config.test.ts` | Expect fork icon, tray, and Builder HQ display names | +34/-10 |
| `frontend/forge.config.ts` | Fork icons and Builder HQ display names/prompts (preserving identity constants) | +30/-29 |
| `frontend/makers/maker-dmg.test.ts` | Expect Builder HQ DMG volume title | +1/-1 |
| `frontend/native/dictation-helper/Info.plist` | Set dictation helper display name and privacy prompts to Builder HQ | +4/-4 |
| `frontend/native/dictation-helper/main.swift` | Use Builder HQ in dictation permission prompts | +2/-2 |
| `frontend/native/repair-installer/guard.sh` | Use Builder HQ in repair installer messages | +3/-3 |
| `frontend/native/update-helper/UpdateProgressState.swift` | Use Builder HQ in update recovery messages | +2/-2 |
| `frontend/native/update-helper/main.swift` | Use Builder HQ in update helper window title and labels | +8/-8 |
| `frontend/native/wake-helper/WakeBrowserActions.swift` | Use Builder HQ in wake helper browser error domain | +1/-1 |
| `frontend/native/wake-helper/WakeLowPower.swift` | Use Builder HQ in sudoers rule header comment | +1/-1 |
| `frontend/native/wake-helper/WakeNetworkActions.swift` | Use Builder HQ in wake helper SCDynamicStore names | +2/-2 |
| `frontend/native/wake-helper/main.swift` | Use Builder HQ in Stay Awake assertion names and upstream fix #12140 autorelease pool drain | +87/-85 |
| `frontend/package-lock.json` | Replaced npm lockfile with `frontend/bun.lock` | +0/-21990 |
| `frontend/package.json` | Add the three dependency and migrate scripts from npm/tsgo to Bun 1.5 | +106/-104 |
| `frontend/release-workflows.test.ts` | Expect `bun run make` in desktop artifact workflow test after Bun migration | +1/-1 |
| `frontend/scripts/build-acp-runtime-helpers.mjs` | Switch ACP runtime helpers from npm/package-lock.json to Bun/bun.lock | +25/-17 |
| `frontend/scripts/build-acp-runtime-helpers.test.mjs` | Update ACP runtime helper tests for Bun invocation and bun.lock | +37/-21 |
| `frontend/scripts/build-acp-runtime.mjs` | Compile patched claude-agent-acp to standalone AOT binary via `bun compile --trim` | +96/-113 |
| `frontend/scripts/build-host-bundle.mjs` | Package compiled AOT `claude-agent-acp` binary alongside legacy Node layout | +10/-2 |
| `frontend/scripts/build-mac-dmg.mjs` | Point DMG volume icon to `assets/fork/icon.icns` | +3/-3 |
| `frontend/scripts/build-mac-dmg.test.mjs` | Expect fork volume icon path in DMG test | +2/-2 |
| `frontend/scripts/dev-cache.mjs` | Detect `node_modules` drift against `bun.lock` and `.ao-warm.json` | +35/-16 |
| `frontend/scripts/dev-prepare.mjs` | Key predev steps on `bun.lock` and compiled `claude-agent-acp` binary | +10/-12 |
| `frontend/scripts/dev-warm.mjs` | Replace `npm ci` and `package-lock.json` caching with `bun install --frozen-lockfile` and `bun.lock` | +40/-42 |
| `frontend/scripts/dev-web.test.mjs` | Expect `bun ./scripts/dev-web.mjs` after Bun migration | +1/-1 |
| `frontend/scripts/release-telemetry.test.ts` | Match Electron Forge 8 `.vite/build/main.cjs` output path | +2/-2 |
| `frontend/scripts/smoke-web.mjs` | Ask the smoke build for the terminal's test seam | +1/-0 |
| `frontend/scripts/sync-tray-catalog.mjs` | Merge fork locale overlay when generating tray catalog | +1/-1 |
| `frontend/scripts/verify-mac-artifact.sh` | Verify compiled AOT `claude-agent-acp` binary entitlements and architecture alongside legacy Node runtime | +30/-16 |
| `frontend/scripts/verify-mac-artifact.test.mjs` | Cover compiled AOT `claude-agent-acp` entitlement checks in macOS artifact verifier tests | +56/-0 |
| `frontend/scripts/verify-release-telemetry.mjs` | Check Electron Forge 8 `.vite/build/main.cjs` bundle path | +1/-1 |
| `frontend/src/api/schema.ts` | Generated OpenAPI TypeScript schema with fork endpoints | +13993/-5407 |
| `frontend/src/docs/package-lock.json` | Replaced npm lockfile with `frontend/src/docs/bun.lock` | +0/-10182 |
| `frontend/src/docs/package.json` | Migrate docs scripts from npm/node to Bun | +27/-27 |
| `frontend/src/main.ts` | Register Studio, Plans, Map windows, crew approval, window material translucency, dev icon, and fork desktop menu command availability/dispatch | +84/-22 |
| `frontend/src/main/auth-callback-page.ts` | Use fork SVG logo on auth callback page | +1/-1 |
| `frontend/src/main/browser-view-host.test.ts` | Upstream perf #11042: test background tab throttling | +22/-4 |
| `frontend/src/main/browser-view-host.ts` | Upstream perf #11042: throttle idle background browser tabs | +14/-5 |
| `frontend/src/main/daemon-auto-restart.integration.test.ts` | Declare `trayController`, since TypeScript 6 emits strict code | +1/-1 |
| `frontend/src/main/editor-handoff.ts` | Export editor discovery helpers for Map window | +1/-0 |
| `frontend/src/main/mac-differential-v2-updater.ts` | Adapt `doDownloadUpdate`/`executeDownload` return type for `electron-updater` 6.8.11 | +4/-4 |
| `frontend/src/main/menu.ts` | Set explicit About/Hide labels and delegate macOS/Windows/Linux menu bar templates to `main/fork/menu.ts` under `VITE_AO_SHELL=1` | +9/-4 |
| `frontend/src/main/remote-proxy.test.ts` | Close the proxy before its HTTP/2 host, so Node 22 does not wait on its session | +2/-0 |
| `frontend/src/main/sentry-main.test.ts` | Update Sentry main tests for `@sentry/electron` 8 and `@sentry/core/server` | +23/-9 |
| `frontend/src/main/sentry-main.ts` | Adapt Sentry init options and scope clearing for `@sentry/electron` 8 | +18/-5 |
| `frontend/src/preload.ts` | Register Studio, Plans, Map, crew, and window material preload bridges | +6/-0 |
| `frontend/src/renderer/artifact-snapshot-main.tsx` | Import fork stylesheet after upstream stylesheet and apply fork theme scope | +3/-0 |
| `frontend/src/renderer/components/AOMascot.tsx` | Render fork `BrandTile` when shell is enabled | +3/-0 |
| `frontend/src/renderer/components/AutomationsView.tsx` | Route webhook Remote access button to General when fork shell hides mobile and export form/details/schedule helpers for Bridge Automations page | +6/-5 |
| `frontend/src/renderer/components/CenterPane.tsx` | Swap in fork `SessionCrumb` in leading topbar slot when shell is enabled | +3/-1 |
| `frontend/src/renderer/components/CommandPalette.tsx` | Omit Connect mobile command and wire fork Command bar model, groups, Bridge row presentation, routes, and ⌘↵ Show all results under shell flag | +98/-35 |
| `frontend/src/renderer/components/ConfirmDialog.tsx` | Tag ConfirmDialog surface with `data-bhq-confirm` tone when shell is enabled | +2/-0 |
| `frontend/src/renderer/components/CreateProjectFlow.tsx` | Guard hidden Cloud offering and render Bridge New project copy, wizard stepper, drop hint, and agents hint under shell flag | +20/-11 |
| `frontend/src/renderer/components/DaemonFailureBanner.tsx` | Delegate background service unreachable state to `ShellDaemonErrorPanel` when shell is enabled | +3/-0 |
| `frontend/src/renderer/components/DaemonStartupLoader.tsx` | Render Bridge `ShellStartupLoader` inside startup gate when shell is enabled | +13/-4 |
| `frontend/src/renderer/components/GlobalToast.tsx` | Add `data-slot="toast"` and delegate to `ShellGlobalToast` for Bridge signal toasts when shell is enabled | +7/-0 |
| `frontend/src/renderer/components/HostOfflineStatus.tsx` | Hide Edit host button when fork shell hides cloud/remoteHosts | +2/-1 |
| `frontend/src/renderer/components/KeyboardShortcutsDialog.tsx` | Delegate to `ForkKeyboardShortcutsDialog` with bare `?` trigger and Bridge sheet layout when shell is enabled | +8/-1 |
| `frontend/src/renderer/components/NewChatPage.tsx` | Wire Crew start chip, New session header/labels under shell flag, composer handle, and hide MobileConnected when fork shell hides mobile | +29/-14 |
| `frontend/src/renderer/components/NotificationCenter.test.tsx` | Dismiss with a whole click, as Radix Popover now needs | +1/-1 |
| `frontend/src/renderer/components/NotificationCenter.tsx` | Drive OS dock badge from Needs you count, route PR notifications to session Details Pull request tab, and render Bridge notifications popover when shell is enabled | +89/-9 |
| `frontend/src/renderer/components/PageTopbar.tsx` | Omit panel topbar bell when fork shell renders it in ShellStrip | +2/-1 |
| `frontend/src/renderer/components/ProjectClickOrchestratorNotice.tsx` | Show fork brand in preview notice | +1/-1 |
| `frontend/src/renderer/components/ReadOnlyFileView.test.tsx` | Let the revealed line's timer start before the clock is moved | +6/-2 |
| `frontend/src/renderer/components/SessionFileExplorer.test.tsx` | Check the preview split as a ratio | +2/-2 |
| `frontend/src/renderer/components/SessionInspector.test.tsx` | Wait for the pull request and push state, which can show up after the file list | +7/-5 |
| `frontend/src/renderer/components/SessionInspector.tsx` | Register Crew, Plan, and fork Details/Checks inspector panels and enable Summary timeline with worktree/archived labels under shell flag | +48/-13 |
| `frontend/src/renderer/components/SessionLinkPreviewCard.tsx` | Tighten `relativeTime` translator signature for `i18next` 27 | +1/-1 |
| `frontend/src/renderer/components/SessionView.remote.test.tsx` | Give the diff viewer a size, which @pierre/diffs 1.7 needs before it draws | +9/-1 |
| `frontend/src/renderer/components/SessionView.test.tsx` | Test a session hosted inside a crew session | +142/-1 |
| `frontend/src/renderer/components/SessionView.tsx` | Attach Crew and Plan inspector views, render fork `SessionHeader`, hide composer on archived sessions when shell is enabled, and leave the rail to the crew session that hosts it | +60/-26 |
| `frontend/src/renderer/components/SessionsBoard.tsx` | Render Crew cards, Plan glance footer, fork `ProjectHeader`, Needs you lane adapter, empty state, and Archive footer when shell is enabled | +65/-17 |
| `frontend/src/renderer/components/SessionsBoardAdapters.tsx` | Pass `planGlance` footer slot to board cards and swap in fork session menu when shell is enabled | +17/-11 |
| `frontend/src/renderer/components/SettingsDialog.integration.test.tsx` | Wait for the harness page, not its list row | +5/-1 |
| `frontend/src/renderer/components/SettingsDialog.tsx` | Add Crew section to project settings dialog and delegate SettingsPane to ForkSettingsPane when shell is enabled | +13/-0 |
| `frontend/src/renderer/components/ShareArtifactPopover.tsx` | Disable Cloud artifact publishing baseUrl when fork shell hides cloud | +2/-1 |
| `frontend/src/renderer/components/Sidebar.tsx` | Render Crew row, filter crew seats, brand tooltip | +7/-3 |
| `frontend/src/renderer/components/SidebarV2.tsx` | Show fork brand label in sidebar v2 | +1/-1 |
| `frontend/src/renderer/components/TaskComposer.test.tsx` | Let pending queries settle before counting renders | +1/-0 |
| `frontend/src/renderer/components/TitlebarNav.tsx` | Delegate to `ShellTitlebar` when shell is enabled, fork brand | +10/-8 |
| `frontend/src/renderer/components/TrayRuntime.tsx` | Delegate to `ShellTrayRuntime` backed by Needs you selector when shell is enabled | +3/-0 |
| `frontend/src/renderer/components/XtermTerminal.tsx` | Keep live terminal opaque with `data-slot="terminal-host"` when fork Bridge theme is active, show the latest output in a returning pane's first frame, and keep the test seam in smoke builds | +8/-4 |
| `frontend/src/renderer/components/app-icons.tsx` | Export Lucide icons used by Crew, Studio and Map | +10/-0 |
| `frontend/src/renderer/components/bots/BotSessionList.tsx` | Guard optional interpolation values for `i18next` 27 `TFunction` | +1/-1 |
| `frontend/src/renderer/components/bots/BotSettingsDialog.test.tsx` | Dismiss with a whole click, as Radix Dialog now needs | +1/-1 |
| `frontend/src/renderer/components/chat/ChatComposer.artifacts.test.tsx` | Mock the client size that react-virtual 3.15 reads | +4/-4 |
| `frontend/src/renderer/components/chat/ChatComposer.tsx` | Expose `setDraft` handle, custom crew `@` mention rows, and feature specs in the `@` menu | +24/-14 |
| `frontend/src/renderer/components/chat/ChatMarkdown.test.tsx` | Upstream fix #9812: test `<br>` rendering in markdown | +25/-0 |
| `frontend/src/renderer/components/chat/ChatMarkdown.tsx` | Upstream fix #9812: render `<br>` in markdown as line break | +9/-3 |
| `frontend/src/renderer/components/chat/ChatTimelineItems.tsx` | Render `CrewMessageSlot` metadata, amber approval framing, and "Review changes" label under shell flag | +14/-2 |
| `frontend/src/renderer/components/chat/ChatWorkspace.tsx` | Attach Crew member header hook, export `providerLive`, collapse crew messages that never ran, and keep the live row still when a turn finishes | +54/-35 |
| `frontend/src/renderer/components/chat/ChatWorkspaceWorkerUpdates.test.tsx` | Test crew messages in a member's chat | +56/-0 |
| `frontend/src/renderer/components/chat/ComposerArtifactPicker.test.tsx` | Mock the client size that react-virtual 3.15 reads | +2/-2 |
| `frontend/src/renderer/components/chat/ComposerEditor.tsx` | Adapt `$getNodeByKey` calls for `lexical` 0.54 | +4/-3 |
| `frontend/src/renderer/components/chat/ComposerSuggestMenu.tsx` | Render `CrewFace` avatar and the specs icon in `@` suggest menu | +8/-3 |
| `frontend/src/renderer/components/chat/ElicitationDock.tsx` | Apply amber Bridge framing and "Send answer" label under shell flag | +9/-2 |
| `frontend/src/renderer/components/chat/QueuedMessageDock.test.tsx` | Test a queued crew message's text | +20/-0 |
| `frontend/src/renderer/components/chat/QueuedMessageDock.tsx` | Show a queued crew message as its sender wrote it | +2/-1 |
| `frontend/src/renderer/components/chat/SessionChatSurface.test.tsx` | Test the crew dock and room routing | +44/-0 |
| `frontend/src/renderer/components/chat/SessionChatSurface.tsx` | Consume `CrewLiveContext` for the crew dock, `@` mentions, and crew room routing of sends and steers | +18/-6 |
| `frontend/src/renderer/components/chat/WorkerUpdates.tsx` | Render relayed crew room, handoff and notice messages via `CrewRelayMessages` | +5/-0 |
| `frontend/src/renderer/components/chat/composerSuggest.ts` | Add `crewLook` field to suggest row type and feature specs to the `@` sources | +5/-1 |
| `frontend/src/renderer/components/chat/useComposerReferences.ts` | Offer the project's feature specs in the `@` menu | +4/-2 |
| `frontend/src/renderer/components/cloud-workspace/CloudDiffFile.tsx` | Pass options object to `parsePatchFiles` for `@pierre/diffs` 1.7 | +1/-1 |
| `frontend/src/renderer/components/diffs/AoDiffFile.tsx` | Pass options object to `parsePatchFiles` for `@pierre/diffs` 1.7 | +1/-1 |
| `frontend/src/renderer/components/diffs/WorkspaceReviewPane.test.tsx` | Upstream perf #11052: test bounded parsed review history | +27/-2 |
| `frontend/src/renderer/components/diffs/WorkspaceReviewPane.tsx` | Pass options object to `parsePatchFiles` for `@pierre/diffs` 1.7 and upstream perf #11052 | +27/-12 |
| `frontend/src/renderer/components/diffs/trailingContext.test.ts` | Pass options object to `parsePatchFiles` for `@pierre/diffs` 1.7 | +3/-3 |
| `frontend/src/renderer/components/onboarding/FirstRunOnboarding.tsx` | Skip Cloud sign-in onboarding step when fork shell hides cloud | +2/-1 |
| `frontend/src/renderer/components/onboarding/OnboardingPreviews.tsx` | Show fork brand in onboarding preview titlebar | +2/-2 |
| `frontend/src/renderer/components/settings/BotsExperienceRow.tsx` | Hide Bots Experience toggle when fork shell hides bots | +6/-0 |
| `frontend/src/renderer/components/settings/ConnectMobileContent.tsx` | Export KeepAwakeRow and hide CloudSuggestionLidRow under fork shell | +3/-2 |
| `frontend/src/renderer/components/settings/EffortPicker.tsx` | Share the effort level labels with the crew screens through `lib/effort-label` | +2/-20 |
| `frontend/src/renderer/components/settings/GeneralSettingsSection.tsx` | Keep attribution opt-out only while on, hide Color Theme picker under Bridge, mount Window material picker and Stay awake + Remote access in General | +22/-11 |
| `frontend/src/renderer/components/settings/HarnessSettingsSection.test.tsx` | Wait for the update advisory before reading the harness page | +2/-1 |
| `frontend/src/renderer/components/settings/SettingsMenuTrigger.tsx` | Add `data-slot="settings-menu-trigger"` for Bridge trigger restyling | +1/-1 |
| `frontend/src/renderer/components/settings/SettingsRow.tsx` | Add `data-slot="settings-row"` for Bridge settings row dividers | +1/-0 |
| `frontend/src/renderer/components/settings/SettingsSection.tsx` | Add `data-slot="settings-group"` on grouped settings containers | +1/-0 |
| `frontend/src/renderer/components/settings/settingsCatalog.tsx` | Filter hidden Cloud, Remote hosts, and Mobile settings sections when fork shell is enabled | +2/-1 |
| `frontend/src/renderer/components/teams/PeopleField.tsx` | Tighten `teamSummary` translator signature for `i18next` 27 | +1/-1 |
| `frontend/src/renderer/components/ui/badge.tsx` | Add `data-variant` attribute on Badge for Bridge status chip tones | +1/-0 |
| `frontend/src/renderer/components/ui/button.tsx` | Add `data-slot="button"`, `data-variant`, and `data-size` for Bridge button styling | +3/-0 |
| `frontend/src/renderer/components/ui/checkbox.tsx` | Add `data-slot="checkbox"` for Bridge checkbox styling | +1/-0 |
| `frontend/src/renderer/components/ui/context-menu.tsx` | Add `data-slot` attributes to context menu parts for Bridge menu styling; share the menu open state | +9/-3 |
| `frontend/src/renderer/components/ui/dropdown-menu.test.tsx` | Test that a closing menu leaves the next menu's clicks alone | +35/-0 |
| `frontend/src/renderer/components/ui/dropdown-menu.tsx` | Add `data-slot` and `data-variant` attributes to dropdown menu parts; share the menu open state; let clicks through once the menu closes | +14/-16 |
| `frontend/src/renderer/components/ui/hover-card.test.tsx` | Test that a card does not open once the pointer has left | +24/-0 |
| `frontend/src/renderer/components/ui/hover-card.tsx` | Keep a card shut once the pointer or focus has left its trigger | +19/-10 |
| `frontend/src/renderer/components/ui/menu-focus.ts` | Share one open state for menus: stay open on an app switch, close when a framed page takes focus | +27/-2 |
| `frontend/src/renderer/components/ui/option-menu.tsx` | Add `data-slot` attributes to option menu parts for Bridge menu styling; share the menu open state; let clicks through once the menu closes | +10/-5 |
| `frontend/src/renderer/components/ui/popover.tsx` | Add `data-slot="popover-content"` for Bridge popover panel styling | +1/-0 |
| `frontend/src/renderer/components/ui/tabs.tsx` | Add `data-slot` and `data-variant` attributes to TabsList and TabsTrigger | +4/-0 |
| `frontend/src/renderer/components/ui/textarea.tsx` | Add a compact size for the crew Team chat box | +9/-3 |
| `frontend/src/renderer/global.d.ts` | Declare `VITE_AO_CREW` env flag type | +2/-0 |
| `frontend/src/renderer/hooks/useAgentAccounts.ts` | Overload `AccountNameT` for `i18next` 27 `TFunction` compatibility | +4/-1 |
| `frontend/src/renderer/hooks/useAppMenuCommand.ts` | Include fork desktop menu command IDs in atomic menu availability reports when shell is enabled | +7/-4 |
| `frontend/src/renderer/hooks/useBotsExperience.ts` | Force bots experience off when fork shell hides bots | +3/-2 |
| `frontend/src/renderer/hooks/useCloudGate.ts` | Force `cloudEnabled` false when fork shell hides cloud | +2/-1 |
| `frontend/src/renderer/hooks/useConversation.local-tail.test.ts` | Upstream perf #11041: test settled history reuse | +7/-1 |
| `frontend/src/renderer/hooks/useConversation.test.tsx` | Upstream fixes #11041/#11708: test live page reuse and immediate approval close | +99/-0 |
| `frontend/src/renderer/hooks/useConversation.ts` | Upstream fixes #11041/#11708: reuse settled history and close approval on accept | +110/-27 |
| `frontend/src/renderer/hooks/useSessionWorkspaceFiles.ts` | Pass options object to `parsePatchFiles` for `@pierre/diffs` 1.7 | +1/-1 |
| `frontend/src/renderer/hooks/useWorkspaceQuery.ts` | Filter bot sessions out of tray selection when fork shell hides bots | +5/-1 |
| `frontend/src/renderer/i18n/all-messages.ts` | Merge fork locale overlays into eager test catalogs | +10/-9 |
| `frontend/src/renderer/i18n/i18next.d.ts` | Type i18next translation keys from merged `enMessages` | +2/-2 |
| `frontend/src/renderer/i18n/instance.test.ts` | Verify Crew copy across all 10 locales | +56/-0 |
| `frontend/src/renderer/i18n/instance.ts` | Merge fork locale overlays in lazy locale loaders | +3/-2 |
| `frontend/src/renderer/i18n/key-maps.ts` | Merge fork shortcut i18n label keys into `shortcutLabelKeys` | +2/-0 |
| `frontend/src/renderer/i18n/messages.ts` | Merge fork English overlay into `enMessages` | +4/-1 |
| `frontend/src/renderer/i18n/renderer-coverage.test.ts` | Allowlist fork brand label in JSX coverage test | +4/-4 |
| `frontend/src/renderer/lib/app-links.ts` | Parse `ao://projects/{id}/specs/{feature}` links | +8/-2 |
| `frontend/src/renderer/lib/apply-initial-theme.ts` | Set `data-bhq` theme scope and apply window material at startup when fork shell is enabled | +8/-1 |
| `frontend/src/renderer/lib/bridge.ts` | Add `theme.setWindowMaterial` fallback on renderer bridge | +1/-0 |
| `frontend/src/renderer/lib/cloud-session.ts` | Treat Cloud sign-in as unconfigured when fork shell hides cloud | +12/-3 |
| `frontend/src/renderer/lib/command-palette.ts` | Extend `NavigateTarget` union with fork route targets and delegate `buildCommands` to fork Command bar when shell is enabled | +6/-1 |
| `frontend/src/renderer/lib/composer-send-failure.ts` | Return a message the crew refused to the composer with its reason | +2/-0 |
| `frontend/src/renderer/lib/event-transport.ts` | Dispatch `crew_updated` CDC events to Crew store | +4/-0 |
| `frontend/src/renderer/lib/exit-feedback-telemetry.test.ts` | Read PostHog events off the wire | +14/-21 |
| `frontend/src/renderer/lib/format-time.ts` | Add `formatDurationCompact` and `useClockNowMs` shared clock | +85/-1 |
| `frontend/src/renderer/lib/palette-registry.ts` | Use `forkSettingsSection` to omit hidden sections, hide color-theme choices under Bridge, and route Keep awake to General | +9/-4 |
| `frontend/src/renderer/lib/session-presentation.ts` | Guard optional interpolation values for `i18next` 27 `TFunction` | +1/-1 |
| `frontend/src/renderer/lib/split-panes.ts` | Enable terminal split panes by default when fork shell is enabled | +2/-0 |
| `frontend/src/renderer/lib/telemetry.init.test.ts` | Read PostHog events off the wire; batches now carry ISO timestamps | +9/-16 |
| `frontend/src/renderer/lib/terminal-themes.ts` | Apply Bridge terminal palette when fork shell is enabled | +2/-1 |
| `frontend/src/renderer/lib/theme.ts` | Default new installs to Dark and force Bridge theme style when fork shell is enabled | +7/-4 |
| `frontend/src/renderer/lib/ui-surfaces.ts` | Register `inspector_plan` UI surface | +1/-0 |
| `frontend/src/renderer/lib/ui-usage-registry.ts` | Map `inspector_plan` telemetry surface | +2/-0 |
| `frontend/src/renderer/lib/use-session-link-navigation.ts` | Open feature spec links | +2/-0 |
| `frontend/src/renderer/main.tsx` | Import fork stylesheet after upstream stylesheet | +1/-0 |
| `frontend/src/renderer/routeTree.gen.ts` | Generated TanStack route tree with fork routes | +299/-105 |
| `frontend/src/renderer/routes/_shell.artifacts.tsx` | Delegate Artifacts route to Bridge `ShellArtifactsPage` when shell is enabled | +7/-1 |
| `frontend/src/renderer/routes/_shell.automations.tsx` | Delegate Automations route to Bridge `ShellAutomationsPage` when shell is enabled | +7/-1 |
| `frontend/src/renderer/routes/_shell.bots.$botId.tsx` | Redirect bot route home when fork shell hides bots | +3/-1 |
| `frontend/src/renderer/routes/_shell.index.tsx` | Render `HomeStart` when shell is enabled | +3/-1 |
| `frontend/src/renderer/routes/_shell.projects.$projectId_.settings.tsx` | Render project settings page route when fork shell is enabled | +3/-1 |
| `frontend/src/renderer/routes/_shell.pull-requests.tsx` | Delegate Pull requests route to Bridge `ShellPullRequestsPage` when shell is enabled | +7/-1 |
| `frontend/src/renderer/routes/_shell.sessions.index.tsx` | Redirect standalone sessions archive to `/archive` when fork shell is enabled | +4/-1 |
| `frontend/src/renderer/routes/_shell.tsx` | Swap `ShellSidebar`, mount `ShellStrip`, wire attention shortcuts to Needs you, and register Studio, Plans, Map hooks | +20/-7 |
| `frontend/src/renderer/routes/_shell.usage.tsx` | Delegate Usage route to Bridge `ShellUsagePage` when shell is enabled | +7/-1 |
| `frontend/src/renderer/stores/ui-store.ts` | Add `crew` project settings section, `crew`/`plan`/`checks` inspector view union members, `windowMaterial` state, and route `openArchive` + `openProjectSettings` to full-page routes when shell is enabled | +34/-5 |
| `frontend/src/renderer/test/setup.ts` | Merge fork locale overlay in synchronous jsdom locale loader and stub `theme.setWindowMaterial` | +3/-1 |
| `frontend/src/renderer/types/conversation.ts` | Expose provider-observed model, effort, and timestamp on `ConversationSnapshot` | +4/-0 |
| `frontend/src/shared/shortcuts.ts` | Merge fork navigation and project tab shortcuts into shortcut catalog and matchers | +7/-2 |
| `frontend/tsconfig.json` | Set explicit `ES2024` lib matching Electron runtime APIs used in frontend | +1/-1 |
| `frontend/vite.main.config.ts` | Register `forkBrandText` plugin in main build | +3/-1 |
| `frontend/vite.renderer.config.ts` | Register `forkBrandText` and Studio, Plans, Map HTML entries; run tests in en-US | +10/-2 |
| `go.work.sum` | Workspace checksum entries for gotreesitter | +405/-13 |
| `package-lock.json` | Replaced npm lockfile with `bun.lock` | +0/-382 |
| `package.json` | Add `fork:check`/`fork:brand-sweep` and migrate root scripts from npm to Bun | +9/-7 |
| `packages/cloud-client/package-lock.json` | Replaced npm lockfile with `packages/cloud-client/bun.lock` | +0/-1688 |
| `packages/cloud-client/package.json` | Migrate cloud-client scripts to `bun check`/`bun test` and upgrade `openapi-typescript`/TS | +7/-8 |
| `packages/cloud-client/src/schema.ts` | Generated OpenAPI TypeScript schema from `openapi-typescript` 7.13 | +174/-116 |
| `packages/mobile/.npmrc` | Replaced `.npmrc` peer-deps config with `packages/mobile/bunfig.toml` | +0/-4 |
| `packages/mobile/package-lock.json` | Replaced npm lockfile with `packages/mobile/bun.lock` | +0/-11277 |
| `packages/mobile/package.json` | Migrate mobile scripts to Bun and trust `@sentry/cli` | +15/-13 |
| `packages/product-ui/package-lock.json` | Replaced npm lockfile with `packages/product-ui/bun.lock` | +0/-2331 |
| `packages/product-ui/package.json` | Migrate product-ui scripts to `bun check` and `bun test --isolate=modules` | +18/-19 |
| `packages/product-ui/src/SessionInspectorView.tsx` | Add `crew`, `plan`, and `checks` inspector panel types, fork `customTopbar` slot, and opt-in `showActivity` timeline rendering | +20/-1 |
| `packages/product-ui/src/SessionsBoardView.tsx` | Add `data-slot="board-card"` for Bridge card styling | +1/-0 |
| `scripts/bootstrap-self-hosted.sh` | Install Bun instead of Node/npm for self-hosted source builds | +33/-19 |
| `scripts/ci-sharding.test.mjs` | Match `bun run vitest` shard commands in frontend CI workflow | +2/-2 |
| `scripts/create-migration.mjs` | Update migration usage hint from `npm` to `bun` | +1/-1 |
| `scripts/create-migration.test.mjs` | Expect `bun run migration:create` in usage test | +1/-1 |
| `scripts/install.sh` | Accept AOT compiled `claude-agent-acp` runtime in host bundles alongside legacy Node layout | +15/-5 |
| `scripts/install.test.sh` | Verify AOT and legacy ACP runtime layouts in host installer tests | +43/-7 |
| `scripts/package-lock.json` | Replaced npm lockfile with `scripts/bun.lock` | +0/-2490 |
| `scripts/setup-self-hosted.sh` | Accept AOT compiled `claude-agent-acp` runtime and guard optional `node/bin` PATH entry | +18/-5 |
| `scripts/setup-self-hosted.test.sh` | Add AOT bundle and `unzip` bootstrap coverage to self-hosted setup tests | +44/-2 |
| `CONTRIBUTING.md` | Use Bun instead of npm in the setup notes | +1/-1 |
| `docs/STATUS.md` | Use Bun instead of npm in the listed commands | +3/-3 |
| `docs/development.md` | Use Bun instead of npm in the development guide | +37/-37 |
| `docs/documentation-map.md` | Use Bun instead of npm in the listed commands | +5/-5 |
| `docs/onboarding-recovery-testing.md` | Use Bun instead of npm in the test commands | +4/-4 |
| `.agents/skills/ao-desktop-dev/SKILL.md` | Use Bun instead of npm in the launch commands | +11/-11 |
| `frontend/e2e/chat-performance.spec.ts` | Use Bun in the run command in the header comment | +1/-1 |
| `frontend/e2e/chat-send-performance.spec.ts` | Use Bun in the run command in the header comment | +1/-1 |
| `frontend/e2e/session-switch-performance.spec.ts` | Use Bun in the run command in the header comment | +1/-1 |
| `frontend/playwright.config.ts` | Start the e2e web server with Bun instead of npm | +1/-1 |
| `packages/cloud-client/README.md` | Use Bun instead of npm in the commands | +1/-1 |
| `packages/mobile/README.md` | Use Bun instead of npm in the commands | +29/-29 |
| `packages/product-ui/README.md` | Use Bun instead of npm in the commands | +4/-4 |
| `test/credential-vault/run-e2e.md` | Use Bun instead of npm in the commands | +1/-1 |
