import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppI18n } from "../i18n/instance";
import { useNudgeLedger } from "../lib/nudges/ledger";
import { TooltipProvider } from "../components/ui/tooltip";
import { mobileStatusQueryKey } from "../lib/mobile-status-key";
import { useUiStore } from "../stores/ui-store";

const mockState = vi.hoisted(() => ({
	commitAttribution: false,
	stayAwakeOn: false,
	stayAwakeLidOn: false,
}));

vi.mock("../lib/shell/shell-flag", () => ({
	shellEnabled: () => true,
}));

vi.mock("../hooks/useStayAwake", () => ({
	useStayAwake: () => ({
		supported: true,
		on: mockState.stayAwakeOn,
		lidOn: mockState.stayAwakeLidOn,
		busy: false,
		error: null,
		set: vi.fn(),
		setLid: vi.fn(),
	}),
}));

vi.mock("../hooks/useSettings", () => ({
	settingsQueryKey: ["settings"],
	useSettings: () => ({
		settings: {
			cloudEnabled: true,
			localEnabled: true,
			botsExperience: true,
			commitAttribution: mockState.commitAttribution,
			cloudControlPlaneUrl: "https://api.aoagents.dev",
			chatHarnesses: ["claude-code"],
		},
		isLoading: false,
		error: null,
	}),
	useUpdateCommitAttribution: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateSessionInterface: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateSessionRetention: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateCanvas: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateSkillSharing: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateVersionRefresh: () => ({ update: vi.fn(), saving: false, error: null }),
}));

import { visibleGlobalSettings } from "../components/settings/settingsCatalog";
import { buildSettingsCommands } from "../lib/palette-registry";
import { useCloudGate } from "../hooks/useCloudGate";
import { useBotsExperience } from "../hooks/useBotsExperience";
import { useCloudSession } from "../lib/cloud-session";
import { useTryCloudNudge } from "../lib/nudges/hooks";
import { useShareAccess } from "../components/ShareArtifactPopover";
import { BotsExperienceRow } from "../components/settings/BotsExperienceRow";
import { GeneralSettingsSection } from "../components/settings/GeneralSettingsSection";
import { HostOfflineStatus } from "../components/HostOfflineStatus";
import { forkHidesCloudSuggestions } from "../lib/shell/shell-flags";

afterEach(() => {
	cleanup();
	mockState.commitAttribution = false;
	mockState.stayAwakeOn = false;
	mockState.stayAwakeLidOn = false;
	useUiStore.setState({ developerMode: false });
});

function ProbeGates() {
	const cloud = useCloudGate();
	const bots = useBotsExperience();
	const session = useCloudSession();
	const share = useShareAccess();
	const tryCloud = useTryCloudNudge();
	return (
		<div>
			<span data-testid="cloud-enabled">{String(cloud.cloudEnabled)}</span>
			<span data-testid="bots-enabled">{String(bots)}</span>
			<span data-testid="cloud-status">{session.status}</span>
			<span data-testid="cloud-configured">{String(session.configured)}</span>
			<span data-testid="share-base-url">{share.baseUrl}</span>
			<span data-testid="share-signed-in">{String(share.signedIn)}</span>
			<span data-testid="try-cloud-nudge">{String(tryCloud)}</span>
		</div>
	);
}

describe("hidden cloud, bots, and mobile surfaces when fork shell is enabled", () => {
	it("hides cloud, remote hosts, and mobile sections from Settings while keeping local sections", () => {
		const sections = visibleGlobalSettings({
			cloudEnabled: true,
			developerMode: true,
			diagnostics: true,
			customCoder: true,
			byoCompute: true,
			selfServeBilling: true,
			teams: "manage",
			notifications: true,
			apiKeys: true,
		}).map((item) => item.id);

		for (const hidden of ["teams", "notifications", "apiKeys", "billing", "coder", "compute", "remoteHosts", "mobile"]) {
			expect(sections).not.toContain(hidden);
		}
		for (const kept of ["general", "harness", "browserProfiles", "computerUse", "shortcuts", "updates", "help"]) {
			expect(sections).toContain(kept);
		}
		expect(forkHidesCloudSuggestions()).toBe(true);
	});

	it("omits hidden palette settings entries and routes Keep awake to General", () => {
		const i18n = createAppI18n();
		const commands = buildSettingsCommands(i18n.t, { developerMode: true, diagnostics: true, mac: true });
		const ids = commands.map((c) => c.id);
		expect(ids).not.toContain("setting:mobile");
		expect(ids).not.toContain("setting:mobile-devices");
		expect(ids).not.toContain("setting:remote-hosts");
		const keepAwake = commands.find((c) => c.id === "setting:keep-awake");
		expect(keepAwake?.action).toMatchObject({ kind: "open-settings-section", section: "general" });
	});

	it("gates cloud, bots, artifact sharing, and nudges through the central hooks", () => {
		useNudgeLedger.setState({ entries: {}, tipsEnabled: true });
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={queryClient}>
				<ProbeGates />
				<BotsExperienceRow />
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("cloud-enabled").textContent).toBe("false");
		expect(screen.getByTestId("bots-enabled").textContent).toBe("false");
		expect(screen.getByTestId("cloud-status").textContent).toBe("unauthenticated");
		expect(screen.getByTestId("cloud-configured").textContent).toBe("false");
		expect(screen.getByTestId("share-base-url").textContent).toBe("");
		expect(screen.getByTestId("share-signed-in").textContent).toBe("false");
		expect(screen.getByTestId("try-cloud-nudge").textContent).toBe("null");
		expect(screen.queryByRole("switch", { name: /bots/i })).toBeNull();
	});

	it("mounts Stay awake (using lidOn, not idle wake) and Remote access inside GeneralSettingsSection, and shows attribution only while on", () => {
		useUiStore.setState({ developerMode: true });
		mockState.stayAwakeOn = true;
		mockState.stayAwakeLidOn = false;
		mockState.commitAttribution = false;
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		queryClient.setQueryData(mobileStatusQueryKey, {
			enabled: false,
			keepAwake: { supported: true, enabled: true, lidSupported: true, lidClosed: false, lidActive: false },
		});

		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<GeneralSettingsSection />
				</TooltipProvider>
			</QueryClientProvider>,
		);

		const stayAwakeSwitch = screen.getByRole("switch", { name: /keep.*awake|stay awake/i });
		expect(stayAwakeSwitch.getAttribute("aria-checked")).toBe("false");
		expect(screen.getByTestId("general-remote-access")).toBeTruthy();
		expect(screen.queryByRole("switch", { name: /attribution/i })).toBeNull();

		cleanup();
		mockState.commitAttribution = true;
		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<GeneralSettingsSection />
				</TooltipProvider>
			</QueryClientProvider>,
		);
		expect(screen.getByRole("switch", { name: /attribution/i })).toBeTruthy();
	});

	it("hides the Edit host button on HostOfflineStatus when remoteHosts is hidden", () => {
		render(
			<TooltipProvider>
				<HostOfflineStatus
					host={{ hostId: "h1", label: "Build Box", status: "offline", failureReason: "unauthorized" } as never}
					label="Build Box"
				/>
			</TooltipProvider>,
		);
		expect(screen.queryByRole("button", { name: /edit/i })).toBeNull();
		expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
	});
});
