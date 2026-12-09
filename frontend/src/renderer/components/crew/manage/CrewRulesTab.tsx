// Fork addition (Crew). Rules tab of the Crew page: per-project crew-wide
// instructions textarea with 20,000-character counter and Save button.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSaveCrewProfile } from "../../../hooks/useCrew";
import { apiErrorMessage } from "../../../lib/api-client";
import type { CrewProfile } from "../../../types/crew";

const MAX_RULES = 20_000;

export function CrewRulesTab({ projectId, profile }: { projectId: string; profile: CrewProfile }) {
	const { t } = useTranslation();
	const save = useSaveCrewProfile(projectId);
	const [draft, setDraft] = useState(profile.instructions);
	const [savedNotice, setSavedNotice] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setDraft(profile.instructions);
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
	const dirty = draft !== profile.instructions;

	return (
		<div data-testid="crew-manage-rules">
			<div className="mb-2.5 mt-[18px] flex items-center gap-2">
				<span className="flex-1 text-[12.5px] font-[450] text-muted-foreground">
					{t("crew.manage.rulesHint", "Every member gets these on this project, before their own instructions.")}
				</span>
			</div>

			<textarea
				aria-label={t("crew.manage.rulesTab", "Rules")}
				value={draft}
				onChange={(e) => {
					setDraft(e.target.value);
					setSavedNotice(false);
				}}
				maxLength={MAX_RULES}
				placeholder={t("crew.manage.rulesPlaceholder", "Add house rules every crew member should follow on this project…")}
				className="shell-card min-h-[280px] w-full resize-y rounded-[10px] px-4 py-3.5 text-[13px] font-[450] leading-[1.6] text-[var(--shell-row-text)] shadow-[0_0_0_1px_var(--border)] outline-none focus:ring-1 focus:ring-foreground"
			/>

			{error ? (
				<p role="alert" className="mt-2 text-xs text-destructive">{error}</p>
			) : null}

			<div className="mt-2.5 flex items-center gap-2 text-[12px] text-[var(--shell-faint)]">
				<span className="shell-tabular" data-testid="crew-rules-count">
					{`${charCount.toLocaleString()} / ${MAX_RULES.toLocaleString()}`}
				</span>
				<span className="flex-1" />
				<span>
					{savedNotice
						? t("crew.manage.rulesSaved", "Saved.")
						: t("crew.manage.rulesNextStart", "Members pick up changes at their next start.")}
				</span>
				<button
					type="button"
					disabled={save.isPending || (!dirty && !error)}
					onClick={() => void handleSave()}
					className="shell-btn-accent ml-2.5 flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-50"
				>
					{t("crew.manage.saveRules", "Save rules")}
				</button>
			</div>
		</div>
	);
}
