import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorHandoffQueryKey } from "../../../hooks/useEditorHandoff";
import { useKeybindingsStore } from "../../../stores/keybindings-store";
import { useUiStore } from "../../../stores/ui-store";
import type { WorkspaceSession } from "../../../types/workspace";
import { BoardSessionCardAdapter } from "../../SessionsBoardAdapters";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../../ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../ui/dropdown-menu";
import { TooltipProvider } from "../../ui/tooltip";
import {
	CrewSessionMenuItems,
	ForkSessionMenuItems,
	ProjectMenuItems,
	SessionArchiveConfirmHost,
	SHELL_MENU_WIDTH_CLASS,
	ShellDropdownMenuScope,
	useConfirmedSessionArchive,
	type ProjectMenuProps,
} from "./index";
import { splitMenuShortcutCaps } from "./ShellMenuEntries";

const { mockShellEnabled, mockTerminateMutate, mockRestoreSession } = vi.hoisted(() => ({
	mockShellEnabled: vi.fn(() => true),
	mockTerminateMutate: vi.fn(),
	mockRestoreSession: vi.fn(async () => ({ status: "success" as const })),
}));

vi.mock("../../../lib/shell/shell-flag", () => ({
	shellEnabled: () => mockShellEnabled(),
	resolveShellEnabled: (env?: string, pref?: string | null) => env === "1" || pref === "1",
}));

vi.mock("../../../hooks/useTerminateSession", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../../hooks/useTerminateSession")>();
	return {
		...actual,
		useTerminateSession: () => ({ mutate: mockTerminateMutate, isPending: false }),
	};
});

vi.mock("../../../hooks/useRestoreSession", () => ({
	useRestoreSession: () => mockRestoreSession,
}));

vi.mock("../../../lib/bridge", () => ({
	aoBridge: {
		editorHandoff: {
			getState: async () => ({
				workspaceAvailable: true,
				preferredEditorId: "vscode",
				targets: [
					{ id: "vscode", name: "VS Code", kind: "editor" },
					{ id: "finder", name: "Finder", kind: "file_manager" },
				],
			}),
			copyWorkspacePath: async () => undefined,
			openIn: async () => undefined,
		},
		clipboard: { writeText: async () => undefined },
		app: { openExternal: async () => undefined },
	},
}));

vi.mock("../../../hooks/useCloudGate", () => ({ useCloudGate: () => ({ cloudEnabled: false }) }));
vi.mock("../../../hooks/useCanResumeAgent", () => ({ useCanResumeAgent: () => false, resumeAgentOnOpen: vi.fn() }));
vi.mock("../../../hooks/useCanMoveSessionHere", () => ({ useCanMoveSessionHere: () => false }));
vi.mock("../../../lib/leave-share", () => ({ useLeaveShareSupported: () => false }));
vi.mock("../../SessionForkControls", () => ({
	useForkSessionFromMenu: () => vi.fn(),
	useSessionForkOptions: () => ({ data: { allowed: true } }),
}));

const sampleSession = {
	id: "sess-login",
	workspaceId: "ao-demo",
	workspaceName: "ao-demo",
	title: "Fix login redirect",
	provider: "claude-code",
	kind: "worker",
	branch: "fix/login-redirect",
	status: "working",
	createdAt: "2026-12-10T09:00:00Z",
	updatedAt: "2026-12-10T09:05:00Z",
	activity: { state: "active", lastActivityAt: "2026-12-10T09:05:00Z" },
	prs: [{ number: 142, url: "https://github.com/example/ao-demo/pull/142", title: "Fix login redirect", state: "open" }],
} as unknown as WorkspaceSession;

const editorState = {
	workspaceAvailable: true,
	preferredEditorId: "vscode",
	targets: [
		{ id: "vscode", name: "VS Code", kind: "editor" },
		{ id: "finder", name: "Finder", kind: "file_manager" },
	],
};

function makeQueryClient() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	qc.setQueryData(editorHandoffQueryKey(sampleSession.id), editorState);
	return qc;
}

function renderInApp(ui: ReactNode, qc = makeQueryClient()) {
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>{ui}</TooltipProvider>
		</QueryClientProvider>,
	);
}

function extractMenuRows() {
	const menu = screen.getByRole("menu");
	return Array.from(menu.querySelectorAll("[role=menuitem], [role=separator]")).map((row) => {
		const role = row.getAttribute("role");
		if (role === "separator") return "separator";
		const disabled = row.getAttribute("aria-disabled") === "true" || row.hasAttribute("data-disabled");
		const text = (row.textContent ?? "").trim();
		return `item|${text}|${disabled ? "disabled" : "enabled"}`;
	});
}

async function settledMenuRows() {
	let rows = extractMenuRows();
	for (let attempt = 0; attempt < 8; attempt += 1) {
		await act(async () => {});
		const next = extractMenuRows();
		if (next.join("\n") === rows.join("\n")) return next;
		rows = next;
	}
	return rows;
}

beforeEach(() => {
	mockShellEnabled.mockReturnValue(true);
	mockTerminateMutate.mockReset();
	mockRestoreSession.mockReset();
	mockRestoreSession.mockResolvedValue({ status: "success" });
	useUiStore.getState().clearGlobalToast();
	useKeybindingsStore.setState({ overrides: {} });
});

afterEach(() => {
	cleanup();
});

describe("ProjectMenuItems parity and accelerators", () => {
	function makeProps(overrides: Partial<ProjectMenuProps> = {}): ProjectMenuProps {
		return {
			pinned: false,
			archivedCount: 3,
			canCrew: true,
			hasPath: true,
			onNewSession: vi.fn(),
			onOpenLeadChat: vi.fn(),
			onOpenBoard: vi.fn(),
			onOpenMap: vi.fn(),
			onOpenStudio: vi.fn(),
			onOpenCrew: vi.fn(),
			onOpenArchive: vi.fn(),
			onCopyPath: vi.fn(),
			onTogglePin: vi.fn(),
			onOpenSettings: vi.fn(),
			onRemoveProject: vi.fn(),
			...overrides,
		};
	}

	it("renders identical items, shortcuts, headers, and order in right-click and dropdown menus", async () => {
		const props = makeProps({
			header: { name: "ao-demo", runningCount: 2, needsYouCount: 3 },
		});
		renderInApp(
			<>
				<ContextMenu>
					<ContextMenuTrigger asChild>
						<button type="button">Project row</button>
					</ContextMenuTrigger>
					<ContextMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<ProjectMenuItems {...props} />
					</ContextMenuContent>
				</ContextMenu>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button type="button">Project actions</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<ShellDropdownMenuScope>
							<ProjectMenuItems {...props} />
						</ShellDropdownMenuScope>
					</DropdownMenuContent>
				</DropdownMenu>
			</>,
		);

		const user = userEvent.setup({ pointerEventsCheck: 0 });
		fireEvent.contextMenu(screen.getByRole("button", { name: "Project row" }));
		const contextRows = await settledMenuRows();
		const contextHeader = screen.getByRole("menu").querySelector('[data-shell-menu-header="true"]');
		expect(contextHeader?.textContent).toContain("ao-demo");
		expect(contextHeader?.textContent).toContain("2 running");
		expect(screen.getByRole("menu").querySelectorAll('[data-shell-menu-caps="true"] kbd').length).toBe(7);
		expect(screen.getByRole("menu").querySelector('[data-shell-menu-stat="true"]')?.textContent).toBe("3");
		fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

		await user.click(screen.getByRole("button", { name: "Project actions" }));
		const dropdownRows = await settledMenuRows();
		const dropdownHeader = screen.getByRole("menu").querySelector('[data-shell-menu-header="true"]');
		expect(dropdownHeader?.textContent).toContain("ao-demo");
		expect(dropdownHeader?.textContent).toContain("2 running");

		expect(dropdownRows).toEqual(contextRows);
		expect(contextRows).toEqual([
			"item|New sessionN|enabled",
			"item|Open lead chatO|enabled",
			"item|BoardB|enabled",
			"item|MapM|enabled",
			"item|StudioS|enabled",
			"item|CrewR|enabled",
			"item|Archive3|enabled",
			"separator",
			"item|Copy path|enabled",
			"item|Pin to top|enabled",
			"item|Project settings,|enabled",
			"separator",
			"item|Remove project|enabled",
		]);
	});

	it("runs single-letter accelerators while open and ignores disabled rows", async () => {
		const props = makeProps({ canCrew: false });
		renderInApp(
			<DropdownMenu defaultOpen>
				<DropdownMenuTrigger asChild>
					<button type="button">Project actions</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
					<ShellDropdownMenuScope>
						<ProjectMenuItems {...props} />
					</ShellDropdownMenuScope>
				</DropdownMenuContent>
			</DropdownMenu>,
		);

		const menu = await screen.findByRole("menu");
		fireEvent.keyDown(menu, { key: "m" });
		expect(props.onOpenMap).not.toHaveBeenCalled();

		fireEvent.keyDown(menu, { key: "," });
		expect(props.onOpenSettings).toHaveBeenCalledOnce();
	});
});

describe("ForkSessionMenuItems parity and keybindings", () => {
	it("renders identical session menu rows in right-click and dropdown renderers", async () => {
		const onOpen = vi.fn();
		const onRename = vi.fn();
		const onArchive = vi.fn();
		renderInApp(
			<>
				<ContextMenu>
					<ContextMenuTrigger asChild>
						<button type="button">Session row</button>
					</ContextMenuTrigger>
					<ContextMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<ForkSessionMenuItems session={sampleSession} onOpen={onOpen} onRename={onRename} onArchive={onArchive} />
					</ContextMenuContent>
				</ContextMenu>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button type="button">Session actions</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<ShellDropdownMenuScope>
							<ForkSessionMenuItems session={sampleSession} onOpen={onOpen} onRename={onRename} onArchive={onArchive} />
						</ShellDropdownMenuScope>
					</DropdownMenuContent>
				</DropdownMenu>
			</>,
		);

		const user = userEvent.setup({ pointerEventsCheck: 0 });
		fireEvent.contextMenu(screen.getByRole("button", { name: "Session row" }));
		const contextRows = await settledMenuRows();
		const sessionHeader = screen.getByRole("menu").querySelector('[data-shell-menu-header="true"]');
		expect(sessionHeader?.textContent).toContain("Fix login redirect");
		expect(screen.getByRole("menu").querySelector('[data-shell-menu-stat="true"]')?.textContent).toBe("#142");
		fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

		await user.click(screen.getByRole("button", { name: "Session actions" }));
		const dropdownRows = await settledMenuRows();

		expect(dropdownRows).toEqual(contextRows);
		expect(contextRows.map((row) => row.split("|")[1] ?? row)).toEqual([
			"Open↵",
			"Rename",
			"Pin",
			"Fork",
			"Open in",
			"Open pull request#142",
			"separator",
			"Copy branch name",
			"Copy link",
			expect.stringMatching(/^Copy path/),
			"separator",
			expect.stringMatching(/^Archive/),
		]);
	});

	it("greys out Open with a tooltip when already viewing that session", async () => {
		renderInApp(
			<DropdownMenu defaultOpen>
				<DropdownMenuTrigger asChild>
					<button type="button">Session actions</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
					<ShellDropdownMenuScope>
						<ForkSessionMenuItems session={sampleSession} isCurrentSession onOpen={vi.fn()} onArchive={vi.fn()} />
					</ShellDropdownMenuScope>
				</DropdownMenuContent>
			</DropdownMenu>,
		);

		const openItem = await screen.findByRole("menuitem", { name: "Open" });
		expect(openItem).toHaveAttribute("data-disabled");
		expect(openItem).toHaveAttribute("title", "You’re on this session");
	});

	it("reflects custom keybindings from the keybindings store on Copy path and Archive", async () => {
		useKeybindingsStore.setState({
			overrides: {
				"archive-session": [{ key: "x", ctrl: false, meta: true, shift: true, alt: false }],
			},
		});
		renderInApp(
			<DropdownMenu defaultOpen>
				<DropdownMenuTrigger asChild>
					<button type="button">Session actions</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
					<ShellDropdownMenuScope>
						<ForkSessionMenuItems session={sampleSession} onOpen={vi.fn()} onArchive={vi.fn()} />
					</ShellDropdownMenuScope>
				</DropdownMenuContent>
			</DropdownMenu>,
		);

		const archiveItem = await screen.findByRole("menuitem", { name: /^Archive/ });
		expect(archiveItem.textContent).toContain("X");
	});

	it("splits macOS, Windows/Linux, and literal shortcut chords into keycaps without mangling multi-char or plus keys", () => {
		expect(splitMenuShortcutCaps("N")).toEqual(["N"]);
		expect(splitMenuShortcutCaps("↵")).toEqual(["↵"]);
		expect(splitMenuShortcutCaps("F2")).toEqual(["F2"]);
		expect(splitMenuShortcutCaps("⌘⇧A")).toEqual(["⌘", "⇧", "A"]);
		expect(splitMenuShortcutCaps("⌘⇧Tab")).toEqual(["⌘", "⇧", "Tab"]);
		expect(splitMenuShortcutCaps("⌘+")).toEqual(["⌘", "+"]);
		expect(splitMenuShortcutCaps("Ctrl+Shift+A")).toEqual(["Ctrl", "Shift", "A"]);
		expect(splitMenuShortcutCaps("Ctrl++")).toEqual(["Ctrl", "+"]);
		expect(splitMenuShortcutCaps("Ctrl+Shift++")).toEqual(["Ctrl", "Shift", "+"]);
	});
});

describe("CrewSessionMenuItems parity", () => {
	it("renders identical items in right-click and dropdown menus and hides Archive until finished", async () => {
		const actions = {
			onOpenSession: vi.fn(),
			onOpenCrewTab: vi.fn(),
			onRename: vi.fn(),
			onArchive: vi.fn(),
		};

		const { rerender } = renderInApp(
			<>
				<ContextMenu>
					<ContextMenuTrigger asChild>
						<button type="button">Crew row</button>
					</ContextMenuTrigger>
					<ContextMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<CrewSessionMenuItems isFinished={false} {...actions} />
					</ContextMenuContent>
				</ContextMenu>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button type="button">Crew actions</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<ShellDropdownMenuScope>
							<CrewSessionMenuItems isFinished={false} {...actions} />
						</ShellDropdownMenuScope>
					</DropdownMenuContent>
				</DropdownMenu>
			</>,
		);

		const user = userEvent.setup({ pointerEventsCheck: 0 });
		fireEvent.contextMenu(screen.getByRole("button", { name: "Crew row" }));
		const contextRows = await settledMenuRows();
		fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

		await user.click(screen.getByRole("button", { name: "Crew actions" }));
		const dropdownRows = await settledMenuRows();
		fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

		expect(dropdownRows).toEqual(contextRows);
		expect(contextRows).toEqual([
			"item|Open crew session↵|enabled",
			"item|Crew tab|enabled",
			"item|Rename|enabled",
		]);

		const qc = makeQueryClient();
		rerender(
			<QueryClientProvider client={qc}>
				<TooltipProvider>
					<DropdownMenu defaultOpen>
						<DropdownMenuTrigger asChild>
							<button type="button">Crew actions</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
							<ShellDropdownMenuScope>
								<CrewSessionMenuItems isFinished {...actions} />
							</ShellDropdownMenuScope>
						</DropdownMenuContent>
					</DropdownMenu>
				</TooltipProvider>
			</QueryClientProvider>,
		);

		expect(await settledMenuRows()).toEqual([
			"item|Open crew session↵|enabled",
			"item|Crew tab|enabled",
			"item|Rename|enabled",
			"separator",
			"item|Archive|enabled",
		]);
	});
});

describe("Session archive confirmation and Undo flow", () => {
	function ArchiveHarness() {
		const archive = useConfirmedSessionArchive();
		return (
			<>
				<DropdownMenu defaultOpen>
					<DropdownMenuTrigger asChild>
						<button type="button">Session actions</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent className={SHELL_MENU_WIDTH_CLASS}>
						<ShellDropdownMenuScope>
							<ForkSessionMenuItems
								session={sampleSession}
								onOpen={vi.fn()}
								onArchive={() => archive.requestArchive(sampleSession)}
							/>
						</ShellDropdownMenuScope>
					</DropdownMenuContent>
				</DropdownMenu>
				<SessionArchiveConfirmHost
					session={archive.pendingSession}
					onCancel={archive.cancelArchive}
					onConfirm={archive.confirmArchive}
				/>
			</>
		);
	}

	it("asks confirmation before archiving, cancels cleanly, and offers Undo after confirming", async () => {
		mockTerminateMutate.mockImplementation((_req, opts?: { onSuccess?: () => void }) => {
			opts?.onSuccess?.();
		});
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		renderInApp(<ArchiveHarness />);

		await user.click(await screen.findByRole("menuitem", { name: /^Archive/ }));
		expect(mockTerminateMutate).not.toHaveBeenCalled();
		expect(await screen.findByRole("dialog")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Cancel" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
		expect(mockTerminateMutate).not.toHaveBeenCalled();

		await user.click(screen.getByRole("button", { name: "Session actions" }));
		await user.click(await screen.findByRole("menuitem", { name: /^Archive/ }));
		await user.click(await screen.findByRole("button", { name: /Confirm/i }));

		expect(mockTerminateMutate).toHaveBeenCalledWith(
			expect.objectContaining({ id: sampleSession.id, deleteArtifacts: false }),
			expect.any(Object),
		);
		const toast = useUiStore.getState().globalToast;
		expect(toast?.title).toBe("Archived Fix login redirect");
		expect(toast?.action?.label).toBe("Undo");
		toast?.action?.run();
		expect(mockRestoreSession).toHaveBeenCalledWith(sampleSession.id, undefined);
	});
});

describe("BoardSessionCardAdapter context menu hook", () => {
	it("uses the unified fork session menu when shell is enabled and confirms archive", async () => {
		mockShellEnabled.mockReturnValue(true);
		const onOpen = vi.fn();
		const onTerminate = vi.fn();
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		renderInApp(
			<BoardSessionCardAdapter
				session={sampleSession}
				onOpen={onOpen}
				onTerminate={onTerminate}
			/>,
		);

		fireEvent.contextMenu(screen.getByTestId("board-session-card"));
		const rows = await settledMenuRows();
		expect(rows.map((row) => row.split("|")[1] ?? row)).toEqual([
			"Open↵",
			"Rename",
			"Pin",
			"Fork",
			"Open in",
			"Open pull request#142",
			"separator",
			"Copy branch name",
			"Copy link",
			expect.stringMatching(/^Copy path/),
			"separator",
			expect.stringMatching(/^Archive/),
		]);

		await user.click(screen.getByRole("menuitem", { name: /^Archive/ }));
		expect(onTerminate).not.toHaveBeenCalled();
		expect(await screen.findByRole("dialog")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: /Confirm/i }));
		expect(onTerminate).toHaveBeenCalledWith({ deleteArtifacts: false });
	});

	it("keeps the upstream SessionContextMenuItems when shell is disabled", async () => {
		mockShellEnabled.mockReturnValue(false);
		renderInApp(
			<BoardSessionCardAdapter
				session={sampleSession}
				onOpen={vi.fn()}
				onTerminate={vi.fn()}
			/>,
		);

		fireEvent.contextMenu(screen.getByTestId("board-session-card"));
		const rows = await settledMenuRows();
		const labels = rows.map((row) => row.split("|")[1] ?? row);
		expect(labels).not.toContain("Open↵");
		expect(labels.some((label) => label.startsWith("Pin session"))).toBe(true);
		expect(labels.some((label) => label.startsWith("Archive session"))).toBe(true);
	});
});
