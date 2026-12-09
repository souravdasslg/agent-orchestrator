// Fork addition (Crew). The plan card on the Studio floor, as Your Yes lays it
// out at your desk while a plan waits for your yes: who planned it, the job,
// its steps (each with whoever has its task, once there is one), then Change
// plan and Approve plan. Only your click approves; Change plan opens the room,
// where you tell the Captain what to change. Placed in board px inside the
// floor's stage; the floor's look is an illustration, an exception to
// DESIGN.md.
import { type CSSProperties, memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useApproveCrewPlan } from "../../../hooks/useCrew";
import { captainOf, stepAssignee } from "../../../lib/crew/crew-jobs";
import art from "../../../lib/studio/floor-art.json";
import { PAPER } from "../../../lib/studio/floor-colors";
import type { CrewJob, CrewMember } from "../../../types/crew";
import { CrewFace } from "../../crew/CrewFace";
import { ruleStyle } from "./FloorArtLayer";

interface PlanCardProps {
	job: CrewJob;
	members: readonly CrewMember[];
	/** Where the board puts it, in board px, plus its animation style while Your Yes brings it up. */
	style?: CSSProperties;
	onChange: () => void;
}

/** The plan card's opacity and transform `at` of the way through Your Yes (below 0 on the way over); undefined at rest. */
export function planCardAt(at: number | undefined): { opacity: number; transform: string } {
	return ruleStyle(art.yes.card.track, at);
}

export const PlanCard = memo(function PlanCard({ job, members, style, onChange }: PlanCardProps) {
	const { t } = useTranslation();
	const approve = useApproveCrewPlan();
	const captain = captainOf(members);
	const steps = job.plan?.steps ?? [];
	const ownerOf = (step: string) => members.find((member) => member.id === stepAssignee(job, step));
	const approveError = useMemo(() => {
		if (!approve.error) return undefined;
		const code = (approve.error as { code?: string }).code;
		if (code === "CREW_APPROVAL_USER_ONLY") return t("crew.plan.restartDaemon");
		const message = approve.error instanceof Error ? approve.error.message : String(approve.error);
		return t("crew.plan.approveError", { message });
	}, [approve.error, t]);
	return (
		<section className="studio-plan" style={style} aria-label={t("studio.plan.aria", { title: job.title })} data-testid="studio-plan-card">
			<div className="studio-plan-head">
				{captain ? <Face member={captain} size={24} ring /> : null}
				<div className="studio-plan-heading">
					<span className="studio-plan-title">{job.title}</span>
					<span className="studio-plan-sub">{t("studio.plan.count", { count: steps.length })}</span>
				</div>
			</div>
			<div className="studio-plan-label">
				{captain ? <Face member={captain} size={14} /> : null}
				<span>{t("studio.plan.steps")}</span>
			</div>
			<ol className="m-0 list-none p-0">
				{steps.map((step, index) => {
					const owner = ownerOf(step);
					return (
						// biome-ignore lint/suspicious/noArrayIndexKey: a plan's steps are plain text and may repeat
						<li key={index} className="studio-plan-step" title={step}>
							{owner ? <Face member={owner} size={22} /> : null}
							<span className="studio-plan-step-title">{step}</span>
							{owner ? <span className="studio-plan-owner">{owner.name}</span> : null}
						</li>
					);
				})}
			</ol>
			{approveError ? (
				<p role="alert" className="studio-plan-error">
					{approveError}
				</p>
			) : null}
			<div className="studio-plan-actions">
				<button type="button" className="studio-plan-change" onClick={onChange}>{t("studio.plan.change")}</button>
				<button type="button" className="studio-plan-approve" disabled={approve.isPending} onClick={() => approve.mutate(job.id)}>{t("studio.plan.approve")}</button>
			</div>
		</section>
	);
});

/** A member's face at a board size, rounded as the boards round theirs (a quarter of its size, at least 3 px). */
function Face({ member, size, ring }: { member: CrewMember; size: number; ring?: boolean }) {
	return (
		<span
			className="studio-plan-face"
			style={{ width: size, height: size, borderRadius: Math.max(3, Math.floor(size / 4)), boxShadow: ring ? `0 0 0 2px ${PAPER}` : undefined }}
		>
			<CrewFace member={member} />
		</span>
	);
}
