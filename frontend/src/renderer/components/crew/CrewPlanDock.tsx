// Fork addition (Crew). The Captain's plan waiting for the user's yes, docked
// above the composer where an agent's question sits today (the shell copies
// ElicitationDock's). Only this click approves; a post never does. "Change
// plan" opens a field here that sends the change to the Captain.
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { SessionMarkerIcon } from "../SessionMarkerGlyph";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export function CrewPlanDock({ captainName, approving, error, onApprove, onChange }: {
	captainName: string;
	approving: boolean;
	error?: string;
	onApprove: () => void;
	/** Sends the user's change to the Captain. */
	onChange: (text: string) => Promise<unknown> | void;
}) {
	const { t } = useTranslation();
	const [changing, setChanging] = useState(false);
	const [draft, setDraft] = useState("");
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
			className="elicitation-dock animate-in fade-in-0 slide-in-from-bottom-1 duration-moderate mb-2 flex flex-col overflow-hidden rounded-[var(--radius-chat-composer)] border border-border-strong bg-surface shadow-sm"
		>
			<div className="flex flex-wrap items-center gap-3 px-4 py-3">
				<span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true"><SessionMarkerIcon marker="input" /></span>
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<p className="text-sm font-medium leading-snug text-foreground">{t("crew.plan.waiting", { name: captainName })}</p>
					<p className="text-xs leading-snug text-muted-foreground">{t("crew.plan.noCode")}</p>
				</div>
				<div className="flex items-center gap-2">
					<Button type="button" variant="ghost" size="sm" aria-expanded={changing} onClick={() => setChanging((open) => !open)}>
						{t("crew.plan.change")}
					</Button>
					<Button type="button" variant="primary" size="sm" disabled={approving} onClick={onApprove}>
						{t("crew.plan.approve")}
					</Button>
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
