// Fork addition (Crew). The Captain's plan waiting for the user's yes, docked
// above the composer where an agent's question sits today (the shell copies
// ElicitationDock's). Only this click approves; a post never does. "Change
// plan" opens a field here that sends the change to the Captain.
import type { TFunction } from "i18next";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Lock, MessageSquare } from "@/components/app-icons";
import { apiErrorCode, apiErrorMessage } from "../../lib/api-client";
import { membersById, resolveStepOwnerId } from "../../lib/crew/crew-jobs";
import { shellEnabled } from "../../lib/shell/shell-flag";
import type { CrewJob, CrewMember } from "../../types/crew";
import { BridgePanel } from "../fork/BridgePanel";
import { SessionMarkerIcon } from "../SessionMarkerGlyph";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { CrewFace } from "./CrewFace";
import "./crew-session.css";

/**
 * A plan change being written, held by the crew session so that opening another member keeps it.
 * Its text and the id it is sent under stay out of React state, so a key redraws only the form.
 */
export function useCrewPlanChange() {
	const [changing, setChanging] = useState(false);
	const [submittingChange, setSubmittingChange] = useState(false);
	const kept = useRef({ text: "", clientMessageId: "" });
	return {
		changing,
		setChanging,
		submittingChange,
		setSubmittingChange,
		readDraft: () => kept.current,
		writeDraft: (text: string) => {
			kept.current = { text, clientMessageId: crypto.randomUUID() };
		},
	};
}

function PlanChangeForm({ captainName, change, onChange }: {
	captainName: string;
	change: ReturnType<typeof useCrewPlanChange>;
	onChange: (text: string, clientMessageId: string) => Promise<unknown> | void;
}) {
	const { t } = useTranslation();
	const { setChanging, submittingChange, setSubmittingChange, readDraft, writeDraft } = change;
	const [draft, setDraft] = useState(() => readDraft().text);
	const submitChange = async (event: FormEvent) => {
		event.preventDefault();
		const text = draft.trim();
		if (!text || submittingChange) return;
		setSubmittingChange(true);
		try {
			await onChange(text, readDraft().clientMessageId);
			writeDraft("");
			setChanging(false);
		} catch {
			// Parent surfaces postError via the error prop.
		}
		setSubmittingChange(false);
	};
	return (
		<form className="flex items-end gap-2 px-5 pb-4" onSubmit={(event) => void submitChange(event)}>
			<Textarea
				aria-label={t("crew.plan.changeAria", { name: captainName })}
				autoFocus
				className="flex-1"
				size="compact"
				disabled={submittingChange}
				onChange={(event) => {
					writeDraft(event.target.value);
					setDraft(event.target.value);
				}}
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
			<Button type="submit" variant="secondary" size="sm" disabled={submittingChange || !draft.trim()}>
				{t("crew.plan.send")}
			</Button>
		</form>
	);
}

/** What the dock says when the daemon refused the user's yes. */
export function crewApproveErrorText(error: unknown, shellOn: boolean, t: TFunction): string | undefined {
	if (!error) return undefined;
	if (apiErrorCode(error) === "CREW_APPROVAL_USER_ONLY") return t(shellOn ? "crew.session.restartBackgroundService" : "crew.plan.restartDaemon");
	return t("crew.plan.approveError", { message: apiErrorMessage(error) });
}

export function CrewPlanDock({ captainName, captain, job, members, approving, error, change, onApprove, onChange }: {
	captainName: string;
	captain?: CrewMember;
	job?: CrewJob;
	members?: readonly CrewMember[];
	approving: boolean;
	error?: string;
	change: ReturnType<typeof useCrewPlanChange>;
	onApprove: () => void;
	/** Sends the user's change to the Captain. */
	onChange: (text: string, clientMessageId: string) => Promise<unknown> | void;
}) {
	const { t } = useTranslation();
	const shellOn = shellEnabled();
	const { changing, setChanging } = change;
	const steps = job?.plan?.steps ?? [];
	const byId = members && membersById(members);
	const seatsById = job ? new Map(job.seats.map((seat) => [seat.memberId, seat])) : undefined;
	const changeForm = changing ? <PlanChangeForm captainName={captainName} change={change} onChange={onChange} /> : null;

	if (shellOn) {
		return (
			<BridgePanel
				tone="amber"
				className="bhq-plan-dock-wrap"
				role="group"
				aria-label={t("crew.session.waitApproval")}
				data-testid="crew-plan-dock"
			>
				<div className="bhq-plan-dock-body">
					<div className="bhq-plan-dock-head">
						{captain ? (
							<CrewFace member={captain} size="xs" />
						) : (
							<span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
								<SessionMarkerIcon marker="input" />
							</span>
						)}
						<span className="min-w-0 truncate">
							<strong className="font-semibold text-foreground">{captainName}</strong>
							{" · "}
							{t("crew.session.planNeedsYes")}
						</span>
						{steps.length > 0 ? (
							<Badge variant="warning" className="ml-auto shrink-0" data-testid="crew-plan-step-count">
								{t("crew.session.planStepCount", { count: steps.length })}
							</Badge>
						) : null}
					</div>
					{job?.title ? <p className="bhq-plan-dock-title">{job.title}</p> : null}
					{steps.length > 0 ? (
						<ol className="bhq-plan-steps" data-testid="crew-plan-steps">
							{steps.map((step, idx) => {
								const ownerId = resolveStepOwnerId(job, step, members);
								const owner = ownerId ? byId?.get(ownerId) : undefined;
								const seat = ownerId ? seatsById?.get(ownerId) : undefined;
								const standby = Boolean(seat?.standby);
								const ownerLabel = standby ? t("crew.sidebar.calledLast") : owner?.name;
								return (
									// biome-ignore lint/suspicious/noArrayIndexKey: steps are ordered plain strings
									<li key={idx} className="bhq-plan-step" data-standby={standby ? "true" : undefined}>
										<span className="bhq-plan-step-num">{String(idx + 1).padStart(2, "0")}</span>
										{owner ? <CrewFace member={owner} size="xs" /> : null}
										<span className="min-w-0 flex-1 truncate">{step}</span>
										{ownerLabel ? <span className="bhq-plan-step-owner">{ownerLabel}</span> : null}
									</li>
								);
							})}
						</ol>
					) : null}
					<div className="bhq-plan-dock-footer">
						<span className="bhq-plan-dock-note">
							<Lock className="size-icon-xs shrink-0" aria-hidden="true" />
							<span>{t("crew.plan.noCode")}</span>
						</span>
						<Button
							type="button"
							size="sm"
							variant="secondary"
							aria-expanded={changing}
							onClick={() => setChanging((open) => !open)}
						>
							<MessageSquare className="size-icon-xs" aria-hidden="true" />
							<span>{t("crew.plan.change")}</span>
						</Button>
						<Button
							type="button"
							size="sm"
							variant="primary"
							data-bhq-tone="warn"
							disabled={approving}
							onClick={onApprove}
						>
							<Check className="size-icon-xs" aria-hidden="true" />
							<span>{t("crew.plan.approve")}</span>
						</Button>
					</div>
				</div>
				{error ? (
					<p role="alert" className="px-5 pb-3 text-xs text-destructive">
						{error}
					</p>
				) : null}
				{changeForm}
			</BridgePanel>
		);
	}

	return (
		<div
			role="group"
			aria-label={t("crew.plan.waitingForYes")}
			data-testid="crew-plan-dock"
			className="elicitation-dock animate-in fade-in-0 slide-in-from-bottom-1 duration-moderate mb-2 flex flex-col overflow-hidden rounded-lg bg-[var(--shell-card,var(--card))] shadow-[0_0_0_1px_var(--border)]"
		>
			<div className="flex flex-col gap-2.5 px-4 py-3.5">
				<div className="flex items-center gap-2 text-xs text-muted-foreground">
					{captain ? (
						<CrewFace member={captain} size="xs" />
					) : (
						<span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
							<SessionMarkerIcon marker="input" />
						</span>
					)}
					<span className="truncate">{t("crew.plan.waiting", { name: captainName })}</span>
				</div>
				{job?.title ? <p className="text-sm font-semibold leading-snug text-foreground">{job.title}</p> : null}
				{steps.length > 0 ? (
					<ol className="m-0 flex list-none flex-col p-0" data-testid="crew-plan-steps">
						{steps.map((step, idx) => {
							const ownerId = resolveStepOwnerId(job, step, members);
							const owner = ownerId ? byId?.get(ownerId) : undefined;
							return (
								// biome-ignore lint/suspicious/noArrayIndexKey: steps are ordered plain strings
								<li key={idx} className="flex h-[30px] items-center gap-2.5 text-control font-[450] text-[var(--shell-row-text,var(--foreground))]">
									<span className="shell-tabular w-4 shrink-0 text-right text-xs text-[var(--shell-faint,var(--color-text-passive))]">{idx + 1}</span>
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
						className="shell-btn-secondary flex h-[28px] items-center rounded-md px-3 text-control font-medium transition-none"
					>
						{t("crew.plan.change")}
					</button>
					<button
						type="button"
						disabled={approving}
						onClick={onApprove}
						className="shell-btn-accent flex h-[28px] items-center rounded-md px-3 text-control font-medium transition-none disabled:opacity-50"
					>
						{t("crew.plan.approve")}
					</button>
				</div>
			</div>
			{error ? (
				<p role="alert" className="px-4 pb-2.5 text-xs text-destructive">{error}</p>
			) : null}
			{changeForm}
		</div>
	);
}
