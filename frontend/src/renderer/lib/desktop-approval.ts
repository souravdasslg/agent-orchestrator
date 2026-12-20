// Fork addition: shared desktop approval-secret header helper for human-only daemon mutations.
import { CREW_APPROVAL_HEADER } from "../../shared/crew-approval";

export async function desktopApprovalHeaders(): Promise<Record<string, string>> {
	if (typeof window === "undefined" || !window.aoCrewApproval) return {};
	try {
		const secret = await window.aoCrewApproval.getSecret();
		return secret ? { [CREW_APPROVAL_HEADER]: secret } : {};
	} catch {
		return {};
	}
}
