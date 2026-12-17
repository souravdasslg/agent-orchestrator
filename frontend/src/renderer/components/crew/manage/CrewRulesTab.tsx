// Fork addition (Crew). Rules tab of the Crew page: per-project crew-wide
// instructions textarea with 20,000-character limit, Settings > Agents link,
// and Save button.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SlidersHorizontal } from "@/components/app-icons";
import { useSaveCrewProfile } from "../../../hooks/useCrew";
import { apiErrorMessage } from "../../../lib/api-client";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import { useUiStore } from "../../../stores/ui-store";
import type { CrewProfile } from "../../../types/crew";
import { BridgePanel } from "../../fork/BridgePanel";
import { Button } from "../../ui/button";

export const MAX_CREW_RULES_CHARS = 20_000;

function clampCodepoints(value: string, max: number): string {
	const chars = [...value];
	return chars.length > max ? chars.slice(0, max).join("") : value;
}

export function CrewRulesTab({
	projectId,
	projectName,
	profile,
}: {
	projectId: string;
	projectName?: string;
	profile: CrewProfile;
}) {
	const { t } = useTranslation();
	const inShell = shellEnabled();
	const openProjectSettings = useUiStore((s) => s.openProjectSettings);
	const save = useSaveCrewProfile(projectId);
	const [draft, setDraft] = useState(() => clampCodepoints(profile.instructions, MAX_CREW_RULES_CHARS));
	const [focused, setFocused] = useState(false);
	const [savedNotice, setSavedNotice] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setDraft(clampCodepoints(profile.instructions, MAX_CREW_RULES_CHARS));
	}, [profile.instructions]);

	const handleSave = async () => {
		setError(null);
		setSavedNotice(false);
		try {
			await save.mutateAsync({
				instructions: draft,
				context: profile.context.map((item) => ({
					id: item.id,
					kind: item.kind,
					title: item.title,
					target: item.target,
					note: item.note,
				})),
			});
			setSavedNotice(true);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const charCount = [...draft].length;
	const atLimit = charCount >= MAX_CREW_RULES_CHARS;
	const dirty = draft !== profile.instructions;

	return (
		<div data-testid="crew-manage-rules">
			<div className="bhq-crew-tb">
				<span className="bhq-crew-hint">
					{inShell
						? t("crew.manage.rulesScopeHint", { project: projectName ?? projectId })
						: t("crew.manage.rulesHint")}
				</span>
				{inShell ? (
					<Button
						type="button"
						variant="quiet"
						size="sm"
						data-testid="crew-rules-open-settings-agents"
						onClick={() => openProjectSettings(projectId, { section: "agents" })}
					>
						<SlidersHorizontal className="size-icon-sm" aria-hidden="true" />
						<span>{t("crew.manage.openSettingsAgents")}</span>
					</Button>
				) : null}
			</div>

			<BridgePanel tone={focused ? "on" : "default"} faceClassName="bhq-crew-rules-face">
				<textarea
					aria-label={t("crew.manage.rulesTab")}
					value={draft}
					onFocus={() => setFocused(true)}
					onBlur={() => setFocused(false)}
					onChange={(e) => {
						setDraft(clampCodepoints(e.target.value, MAX_CREW_RULES_CHARS));
						setSavedNotice(false);
					}}
					maxLength={MAX_CREW_RULES_CHARS}
					placeholder={t("crew.manage.rulesPlaceholder")}
					className="bhq-crew-rules-textarea"
				/>

				{error ? (
					<p role="alert" className="px-5 pb-2 text-xs text-destructive">
						{error}
					</p>
				) : null}

				<div className="bhq-crew-rules-ft">
					<span
						className="bhq-crew-rules-count"
						data-testid="crew-rules-count"
						data-at-limit={atLimit ? "true" : undefined}
					>
						{`${charCount.toLocaleString()} / ${MAX_CREW_RULES_CHARS.toLocaleString()}`}
					</span>
					<span className="bhq-crew-rules-say">
						{savedNotice
							? t("crew.manage.rulesSaved")
							: atLimit
								? t("crew.manage.rulesAtLimit")
								: t("crew.manage.rulesNextStart")}
					</span>
					<Button
						type="button"
						variant="primary"
						size="sm"
						disabled={save.isPending || (!dirty && !error)}
						onClick={() => void handleSave()}
					>
						{t("crew.manage.saveRules")}
					</Button>
				</div>
			</BridgePanel>
		</div>
	);
}
