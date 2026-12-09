// Fork addition (Crew). The Captain's plan waiting for the user's yes, docked
// above the composer where an agent's question sits today (the shell copies
// ElicitationDock's). Only this click approves; a post never does. "Change
// plan" opens a field here that sends the change to the Captain.
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { stepAssignee } from "../../lib/crew/crew-jobs";
import type { CrewJob, CrewMember } from "../../types/crew";
import { SessionMarkerIcon } from "../SessionMarkerGlyph";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { CrewFace } from "./CrewFace";

export function CrewPlanDock({ captainName, captain, job, members, approving, error, onApprove, onChange }: {
	captainName: string;
	captain?: CrewMember;
	job?: CrewJob;
	members?: readonly CrewMember[];
	approving: boolean;
	error?: string;
	onApprove: () => void;
	/** Sends the user's change to the Captain. */
	onChange: (text: string) => Promise<unknown> | void;
}) {
	const { t } = useTranslation();
	const [changing, setChanging] = useState(false);
	const [draft, setDraft] = useState("");
	const steps = job?.plan?.steps ?? [];
	const submitChange = async (event: FormEvent) => {
		event.preventDefault();
		const text = draft.trim();
		if (!text) return;
		await onChange(text);
		setDraft("");
		setChanging(false);
	};
	return (
		<div
			role="group"
			aria-label={t("crew.plan.waitingForYes")}
			data-testid="crew-plan-dock"
			className="elicitation-dock animate-in fade-in-0 slide-in-from-bottom-1 duration-moderate mb-2 flex flex-col overflow-hidden rounded-[12px] bg-[var(--shell-card,var(--card))] shadow-[0_0_0_1px_var(--border)]"
		>
			<div className="flex flex-col gap-2.5 px-4 py-3.5">
				<div className="flex items-center gap-2 text-[12px] text-muted-foreground">
					{captain ? (
						<CrewFace member={captain} size="xs" />
					) : (
						<span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
							<SessionMarkerIcon marker="input" />
						</span>
					)}
					<span className="truncate">{t("crew.plan.waiting", { name: captainName })}</span>
				</div>
				{job?.title ? <p className="text-[14.5px] font-semibold leading-snug text-foreground">{job.title}</p> : null}
				{steps.length > 0 ? (
					<ol className="m-0 flex list-none flex-col p-0" data-testid="crew-plan-steps">
						{steps.map((step, idx) => {
							const ownerId = job ? stepAssignee(job, step) : undefined;
							const owner = ownerId ? members?.find((m) => m.id === ownerId) : undefined;
							return (
								// biome-ignore lint/suspicious/noArrayIndexKey: steps are ordered plain strings
								<li key={idx} className="flex h-[30px] items-center gap-2.5 text-[13px] font-[450] text-[var(--shell-row-text,var(--foreground))]">
									<span className="shell-tabular w-4 shrink-0 text-right text-[12px] text-[var(--shell-faint,var(--color-text-passive))]">{idx + 1}</span>
									{owner ? <CrewFace member={owner} size="xs" /> : null}
									<span className="min-w-0 flex-1 truncate">{step}</span>
								</li>
							);
						})}
					</ol>
				) : (
					<p className="text-xs leading-snug text-muted-foreground">{t("crew.plan.noCode")}</p>
				)}
				<div className="flex items-center justify-end gap-2 pt-0.5">
					<button
						type="button"
						aria-expanded={changing}
						onClick={() => setChanging((open) => !open)}
						className="shell-btn-secondary flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium transition-none"
					>
						{t("crew.plan.change")}
					</button>
					<button
						type="button"
						disabled={approving}
						onClick={onApprove}
						className="shell-btn-accent flex h-[28px] items-center rounded-[7px] px-3 text-[12.5px] font-medium transition-none disabled:opacity-50"
					>
						{t("crew.plan.approve")}
					</button>
				</div>
			</div>
			{error ? (
				<p role="alert" className="px-4 pb-2.5 text-xs text-destructive">{error}</p>
			) : null}
			{changing ? (
				<form className="flex items-end gap-2 px-4 pb-3" onSubmit={(event) => void submitChange(event)}>
					<Textarea
						aria-label={t("crew.plan.changeAria", { name: captainName })}
						autoFocus
						className="min-h-9 flex-1 resize-none text-sm"
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
								event.preventDefault();
								event.currentTarget.form?.requestSubmit();
							}
						}}
						placeholder={t("crew.plan.changePlaceholder", { name: captainName })}
						rows={1}
						value={draft}
					/>
					<Button type="submit" variant="secondary" size="sm" disabled={!draft.trim()}>
						{t("crew.plan.send")}
					</Button>
				</form>
			) : null}
		</div>
	);
}
