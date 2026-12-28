// Fork addition (Crew). What the user can do to one crew job from the screens that show it, and why it failed.
import { useTranslation } from "react-i18next";
import { apiErrorCode, apiErrorMessage } from "../lib/api-client";
import { useApproveCrewPlan, useCallCrewMember, useCancelCrewJob, useCrewHandoff, usePauseCrewJob, useResumeCrewJob } from "./useCrew";

/** Any new action takes away what an earlier one left on screen; `clearOthers` does so for the screen's own errors. */
export function useCrewJobActions({ jobId, shellOn, clearOthers }: { jobId: string; shellOn: boolean; clearOthers: () => void }) {
	const { t } = useTranslation();
	const { mutate: approvePlan, reset: resetApprove, error: approveFailure, isPending: approving } = useApproveCrewPlan();
	const { mutate: handOffPen, reset: resetHandoff, error: handoffFailure, isPending: handingOff } = useCrewHandoff();
	const { mutate: callIn, reset: resetCall, error: callFailure, isPending: calling } = useCallCrewMember();
	const { mutate: pauseJob, reset: resetPause, error: pauseFailure, isPending: pausing } = usePauseCrewJob();
	const { mutate: resumeJob, reset: resetResume, error: resumeFailure, isPending: resuming } = useResumeCrewJob();
	const { mutate: cancelJob, reset: resetCancel, error: cancelFailure } = useCancelCrewJob();

	const clearErrors = () => {
		if (approveFailure) resetApprove();
		if (handoffFailure) resetHandoff();
		if (callFailure) resetCall();
		if (pauseFailure) resetPause();
		if (resumeFailure) resetResume();
		if (cancelFailure) resetCancel();
		clearOthers();
	};
	const failure = pauseFailure ?? resumeFailure ?? handoffFailure ?? callFailure ?? cancelFailure;
	const onlyUserMayApprove = apiErrorCode(approveFailure) === "CREW_APPROVAL_USER_ONLY";

	return {
		approve: (onSuccess?: () => void) => {
			clearErrors();
			approvePlan(jobId, { onSuccess });
		},
		handOff: (toMemberId: string) => {
			clearErrors();
			handOffPen({ jobId, toMemberId });
		},
		call: (memberId: string) => {
			clearErrors();
			callIn({ jobId, memberId });
		},
		pause: () => {
			clearErrors();
			pauseJob(jobId);
		},
		resume: () => {
			clearErrors();
			resumeJob(jobId);
		},
		cancel: () => {
			clearErrors();
			cancelJob({ jobId });
		},
		approving,
		handingOff,
		calling,
		pausing,
		resuming,
		clearErrors,
		actionError: failure ? apiErrorMessage(failure) : undefined,
		approveError: onlyUserMayApprove
			? t(shellOn ? "crew.session.restartBackgroundService" : "crew.plan.restartDaemon")
			: approveFailure
				? t("crew.plan.approveError", { message: apiErrorMessage(approveFailure) })
				: undefined,
	};
}
