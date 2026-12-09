// Fork addition (Crew). Settings > Crew summary card: shows the project's
// crew faces, member/rules/context/memory summary, and an Open crew page button.
// Full management (Members, Rules, Context, Memory, Copy) lives on /projects/<id>/crew/manage.

import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCrewMembers, useCrewMemory, useCrewProfile } from "../../hooks/useCrew";
import { useUiStore } from "../../stores/ui-store";
import type { ProjectSettingsSaveState } from "../ProjectSettingsForm";
import "../shell/shell.css";
import { CrewFaceStack } from "./CrewFace";

export function CrewProjectSettings({
	projectId,
}: {
	projectId: string;
	onSaveState: (state: ProjectSettingsSaveState) => void;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const closeSettings = useUiStore((s) => s.closeSettings);
	const membersQuery = useCrewMembers(projectId);
	const profileQuery = useCrewProfile(projectId);
	const memoryQuery = useCrewMemory(projectId, false);

	if (membersQuery.error) {
		return (
			<p className="text-sm text-error" role="alert">
				{t("crew.room.error", { message: membersQuery.error.message })}
			</p>
		);
	}
	if (!membersQuery.data) {
		return (
			<p className="text-sm text-settings-muted" role="status">
				{t("crew.room.loading")}
			</p>
		);
	}

	const members = membersQuery.data;
	const profile = profileQuery.data;
	const rulesSet = Boolean(profile?.instructions.trim());
	const pinnedCount = profile?.context.length ?? 0;
	const notesCount = memoryQuery.data?.length ?? 0;

	const summaryParts = [
		rulesSet ? t("crew.manage.summaryRulesSet", "Rules set") : t("crew.manage.summaryNoRules", "No rules yet"),
		t("crew.manage.pinnedCount", { count: pinnedCount, defaultValue: "{{count}} pinned items" }),
		t("crew.manage.notesCount", { count: notesCount, defaultValue: "{{count}} memory notes" }),
	];

	const openCrewPage = () => {
		closeSettings();
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId } });
	};

	return (
		<div className="flex flex-col gap-2.5" data-testid="crew-settings">
			<div className="shell-card flex min-h-[76px] items-center gap-3.5 rounded-[10px] px-[14px] py-3">
				<CrewFaceStack members={members} max={6} />
				<div className="min-w-0 flex-1">
					<div className="text-[13.5px] font-medium text-foreground">
						{t("crew.manage.memberCount", { count: members.length, defaultValue: "{{count}} members" })}
					</div>
					<div className="mt-1 truncate text-[12px] font-[450] text-muted-foreground">
						{summaryParts.join(" · ")}
					</div>
				</div>
				<button
					type="button"
					onClick={openCrewPage}
					className="shell-btn-accent flex h-[28px] shrink-0 items-center rounded-[7px] px-3 text-[12.5px] font-medium"
				>
					{t("crew.manage.openCrewPage", "Open crew page")}
				</button>
			</div>
			<p className="text-[12px] font-[450] text-[var(--shell-faint)]">
				{t("crew.manage.settingsSummaryHint", "Members, rules, context and memory are managed on the crew page.")}
			</p>
		</div>
	);
}
