import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppI18n } from "../i18n/instance";
import { useNudgeLedger } from "../lib/nudges/ledger";

vi.mock("../lib/shell/shell-flag", () => ({
	shellEnabled: () => true,
}));

vi.mock("../hooks/useStayAwake", () => ({
	useStayAwake: () => ({
		supported: true,
		on: false,
		lidOn: false,
		busy: false,
		error: null,
		set: vi.fn(),
		setLid: vi.fn(),
	}),
}));

vi.mock("../hooks/useSettings", () => ({
	settingsQueryKey: ["settings"],
	useSettings: () => ({
		settings: { cloudEnabled: true, localEnabled: true, botsExperience: true, commitAttribution: true },
		isLoading: false,
	}),
}));

import { visibleGlobalSettings } from "../components/settings/settingsCatalog";
import { buildSettingsCommands } from "../lib/palette-registry";
import { useCloudGate } from "../hooks/useCloudGate";
import { useBotsExperience } from "../hooks/useBotsExperience";
import { useReportNudgeShown } from "../lib/nudges/hooks";
import { FooterDevicesMenu } from "../components/FooterDevicesMenu";
import { BotsExperienceRow } from "../components/settings/BotsExperienceRow";
import { GeneralStayAwakeRow } from "../components/fork/GeneralStayAwakeRow";

afterEach(cleanup);

function ProbeCloudAndBots() {
	const cloud = useCloudGate();
	const bots = useBotsExperience();
	useReportNudgeShown({
		nudge: { kind: "try_cloud" } as any,
		id: "try_cloud",
		surface: "new_chat",
		act: () => {},
	});
	return (
		<div>
			<span data-testid="cloud-enabled">{String(cloud.cloudEnabled)}</span>
			<span data-testid="bots-enabled">{String(bots)}</span>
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

	it("forces cloud and bots off, renders nothing for hidden controls, keeps Stay awake in General, and never records nudges", () => {
		useNudgeLedger.setState({ entries: {}, tipsEnabled: true });
		const queryClient = new QueryClient();
		render(
			<QueryClientProvider client={queryClient}>
				<ProbeCloudAndBots />
				<FooterDevicesMenu onOpenDevicesPage={() => {}} />
				<BotsExperienceRow />
				<GeneralStayAwakeRow />
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("cloud-enabled").textContent).toBe("false");
		expect(screen.getByTestId("bots-enabled").textContent).toBe("false");
		expect(screen.queryByRole("switch", { name: /bots/i })).toBeNull();
		expect(screen.getByRole("switch", { name: /keep.*awake|stay awake/i })).toBeTruthy();
		expect(Object.keys(useNudgeLedger.getState().entries)).toEqual([]);
	});
});
