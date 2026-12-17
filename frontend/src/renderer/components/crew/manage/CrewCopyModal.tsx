// Fork addition (Crew). Modal to copy members, rules, and/or pinned files
// from another local project into this project. Memory never copies.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCopyCrew, useCrewMembers, useCrewProfile } from "../../../hooks/useCrew";
import { useWorkspaceQuery } from "../../../hooks/useWorkspaceQuery";
import { apiErrorMessage } from "../../../lib/api-client";
import { crewAvailable } from "../../../lib/crew/crew-scope";
import { shellEnabled } from "../../../lib/shell/shell-flag";
import { cn } from "../../../lib/utils";
import type { CrewCopyPart, CrewMember } from "../../../types/crew";
import type { WorkspaceSummary } from "../../../types/workspace";

const EMPTY_WORKSPACES: readonly WorkspaceSummary[] = [];
const EMPTY_MEMBERS: readonly CrewMember[] = [];
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
	settingsDialogBodyClass,
	settingsDialogContentClass,
	settingsDialogFooterClass,
	settingsDialogHeaderClass,
} from "../../ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";

export function CrewCopyModal({
	open,
	projectId,
	projectName,
	onOpenChange,
}: {
	open: boolean;
	projectId: string;
	projectName: string;
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useTranslation();
	const inShell = shellEnabled();
	const workspaces = useWorkspaceQuery({ enabled: open }).data ?? EMPTY_WORKSPACES;
	const candidates = useMemo(
		() => workspaces.filter((w) => w.id !== projectId && crewAvailable(w)),
		[workspaces, projectId],
	);
	const [fromProjectId, setFromProjectId] = useState(candidates[0]?.id ?? "");
	const [copyMembers, setCopyMembers] = useState(true);
	const [copyRules, setCopyRules] = useState(true);
	const [copyContext, setCopyContext] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setError(null);
		setFromProjectId((current) =>
			candidates.some((c) => c.id === current) ? current : (candidates[0]?.id ?? ""),
		);
	}, [candidates, open]);

	const srcMembers = useCrewMembers(fromProjectId, open && Boolean(fromProjectId)).data ?? EMPTY_MEMBERS;
	const srcProfile = useCrewProfile(fromProjectId, open && Boolean(fromProjectId)).data;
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
			onOpenChange(false);
		} catch (err) {
			setError(apiErrorMessage(err));
		}
	};

	const canSubmit = Boolean(fromProjectId) && (copyMembers || copyRules || copyContext) && !copy.isPending;

	return (
		<Dialog open={open} onOpenChange={(next) => { if (!copy.isPending) onOpenChange(next); }}>
			<DialogContent
				showCloseButton={false}
				data-testid="crew-copy-modal"
				className={cn(settingsDialogContentClass, "w-[min(520px,calc(100vw-32px))]")}
			>
				<div data-slot="dialog-header" className={settingsDialogHeaderClass}>
					<DialogTitle className="text-subtitle font-semibold text-foreground">
						{t("crew.manage.copyTitle", { name: projectName })}
					</DialogTitle>
					<DialogDescription className="text-control leading-snug text-muted-foreground">
						{t("crew.manage.copyLead", { name: projectName })}
					</DialogDescription>
				</div>

				<div data-slot="dialog-body" className={settingsDialogBodyClass}>
					{candidates.length === 0 ? (
						<p className="text-control text-passive">{t("crew.manage.copyNoOtherProjects")}</p>
					) : (
						<>
							<div>
								<label htmlFor="crew-copy-from" className="mb-1.5 block text-xs text-muted-foreground">
									{t("crew.manage.copyFrom")}
								</label>
								<Select value={fromProjectId} onValueChange={setFromProjectId}>
									<SelectTrigger id="crew-copy-from" className="w-full" size="sm">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{candidates.map((w) => (
											<SelectItem key={w.id} value={w.id}>
												{w.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>

							<div className="flex flex-col divide-y divide-border">
								<label htmlFor="crew-copy-members" className="flex h-10 items-center gap-2.5 text-control text-foreground">
									<Checkbox
										id="crew-copy-members"
										checked={copyMembers}
										onCheckedChange={(checked) => setCopyMembers(checked === true)}
									/>
									<span>{t("crew.manage.membersTab")}</span>
									<span className="ml-auto font-mono text-caption text-passive">
										{t("crew.manage.memberCount", { count: srcMembers.length })}
									</span>
								</label>
								<label htmlFor="crew-copy-rules" className="flex h-10 items-center gap-2.5 text-control text-foreground">
									<Checkbox
										id="crew-copy-rules"
										checked={copyRules}
										onCheckedChange={(checked) => setCopyRules(checked === true)}
									/>
									<span>{t("crew.manage.rulesTab")}</span>
									<span className="ml-auto font-mono text-caption text-passive">
										{t("crew.manage.charCount", { count: srcProfile?.instructions.length ?? 0 })}
									</span>
								</label>
								<label htmlFor="crew-copy-context" className="flex h-10 items-center gap-2.5 text-control text-foreground">
									<Checkbox
										id="crew-copy-context"
										checked={copyContext}
										onCheckedChange={(checked) => setCopyContext(checked === true)}
									/>
									<span>{inShell ? t("crew.manage.filesTab") : t("crew.manage.contextTab")}</span>
									<span className="ml-auto font-mono text-caption text-passive">
										{t("crew.manage.pinnedCount", { count: srcProfile?.context.length ?? 0 })}
									</span>
								</label>
							</div>
						</>
					)}

					{error ? (
						<p role="alert" className="text-xs text-destructive">
							{error}
						</p>
					) : null}
				</div>

				<div data-slot="dialog-footer" className={settingsDialogFooterClass}>
					<Button type="button" variant="secondary" disabled={copy.isPending} onClick={() => onOpenChange(false)}>
						{t("common.cancel")}
					</Button>
					<Button type="button" variant="primary" disabled={!canSubmit} onClick={() => void handleSubmit()}>
						{t("crew.manage.copyAction")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
