// Fork addition (Crew). Modal to copy members, rules, and/or pinned context
// from another local project into this project. Memory never copies.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCopyCrew, useCrewMembers, useCrewProfile } from "../../../hooks/useCrew";
import { useWorkspaceQuery } from "../../../hooks/useWorkspaceQuery";
import { apiErrorMessage } from "../../../lib/api-client";
import { crewAvailable } from "../../../lib/crew/crew-scope";
import type { CrewCopyPart } from "../../../types/crew";

export function CrewCopyModal({
	projectId,
	projectName,
	onClose,
}: {
	projectId: string;
	projectName: string;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery().data ?? [];
	const candidates = useMemo(
		() => workspaces.filter((w) => w.id !== projectId && crewAvailable(w)),
		[workspaces, projectId],
	);
	const [fromProjectId, setFromProjectId] = useState(candidates[0]?.id ?? "");
	const [copyMembers, setCopyMembers] = useState(true);
	const [copyRules, setCopyRules] = useState(true);
	const [copyContext, setCopyContext] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const srcMembers = useCrewMembers(fromProjectId, Boolean(fromProjectId)).data ?? [];
	const srcProfile = useCrewProfile(fromProjectId, Boolean(fromProjectId)).data;
	const copy = useCopyCrew(projectId);

	const handleSubmit = async () => {
		const parts: CrewCopyPart[] = [];
		if (copyMembers) parts.push("members");
		if (copyRules) parts.push("rules");
		if (copyContext) parts.push("context");
		if (!fromProjectId || parts.length === 0) return;
		setError(null);
		try {
			await copy.mutateAsync({ fromProjectId, parts });
			onClose();
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const canSubmit = Boolean(fromProjectId) && (copyMembers || copyRules || copyContext) && !copy.isPending;

	return (
		<div className="fixed inset-0 z-modal flex items-center justify-center bg-black/55" data-testid="crew-copy-modal">
			<div className="w-[520px] max-w-[92vw] rounded-[14px] bg-[var(--shell-surface-raised,var(--popover))] p-5 shadow-2xl ring-1 ring-border">
				<h2 className="text-[15.5px] font-semibold text-foreground">
					{t("crew.manage.copyTitle", { name: projectName, defaultValue: "Copy a crew into {{name}}" })}
				</h2>
				<p className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">
					{t("crew.manage.copyLead", {
						name: projectName,
						defaultValue: "Replaces what {{name}} has now for the parts you pick. Memory stays with each project.",
					})}
				</p>

				{candidates.length === 0 ? (
					<p className="mt-4 text-[13px] text-[var(--shell-faint)]">
						{t("crew.manage.copyNoOtherProjects", "Add another local project first to copy its crew.")}
					</p>
				) : (
					<>
						<div className="mt-4">
							<label htmlFor="crew-copy-from" className="mb-1.5 block text-[12px] text-muted-foreground">
								{t("crew.manage.copyFrom", "From")}
							</label>
							<select
								id="crew-copy-from"
								value={fromProjectId}
								onChange={(e) => setFromProjectId(e.target.value)}
								className="h-8 w-full rounded-[8px] bg-background px-2.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none"
							>
								{candidates.map((w) => (
									<option key={w.id} value={w.id}>
										{w.name}
									</option>
								))}
							</select>
						</div>

						<div className="mt-3.5 flex flex-col">
							<label className="flex h-9 cursor-pointer items-center gap-2.5 text-[13px] text-[var(--shell-row-text)]">
								<input
									type="checkbox"
									checked={copyMembers}
									onChange={(e) => setCopyMembers(e.target.checked)}
									className="size-4 accent-[var(--shell-action-accent)]"
								/>
								<span>{t("crew.manage.membersTab", "Members")}</span>
								<span className="ml-auto text-[12px] text-[var(--shell-faint)]">
									{t("crew.manage.memberCount", { count: srcMembers.length, defaultValue: "{{count}} members" })}
								</span>
							</label>
							<label className="flex h-9 cursor-pointer items-center gap-2.5 text-[13px] text-[var(--shell-row-text)]">
								<input
									type="checkbox"
									checked={copyRules}
									onChange={(e) => setCopyRules(e.target.checked)}
									className="size-4 accent-[var(--shell-action-accent)]"
								/>
								<span>{t("crew.manage.rulesTab", "Rules")}</span>
								<span className="ml-auto text-[12px] text-[var(--shell-faint)]">
									{t("crew.manage.charCount", {
										count: srcProfile?.instructions.length ?? 0,
										defaultValue: "{{count}} characters",
									})}
								</span>
							</label>
							<label className="flex h-9 cursor-pointer items-center gap-2.5 text-[13px] text-[var(--shell-row-text)]">
								<input
									type="checkbox"
									checked={copyContext}
									onChange={(e) => setCopyContext(e.target.checked)}
									className="size-4 accent-[var(--shell-action-accent)]"
								/>
								<span>{t("crew.manage.contextTab", "Context")}</span>
								<span className="ml-auto text-[12px] text-[var(--shell-faint)]">
									{t("crew.manage.pinnedCount", {
										count: srcProfile?.context.length ?? 0,
										defaultValue: "{{count}} pinned items",
									})}
								</span>
							</label>
						</div>
					</>
				)}

				{error ? (
					<p role="alert" className="mt-3 rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
						{error}
					</p>
				) : null}

				<div className="mt-5 flex justify-end gap-2">
					<button
						type="button"
						onClick={onClose}
						className="shell-btn-secondary flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium"
					>
						{t("common.cancel", "Cancel")}
					</button>
					<button
						type="button"
						disabled={!canSubmit}
						onClick={() => void handleSubmit()}
						className="shell-btn-accent flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-50"
					>
						{t("crew.manage.copyAction", "Copy crew")}
					</button>
				</div>
			</div>
		</div>
	);
}
