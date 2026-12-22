// Fork addition (Crew). Formats provider-observed vs configured agent, model,
// and reasoning effort for Crew headers, member rows, member settings, and
// normal session headers (where a newer observed report beats a stale reroute).
import type { TFunction } from "i18next";
import { agentModelDisplayLabel } from "../agent-model-choices";
import { agentLabel } from "../agent-options";
import { formatEffortLabel } from "../../components/settings/EffortPicker";
import type { CrewJob, CrewMember, CrewSeat } from "../../types/crew";

export interface ObservedModelSnapshot {
	settings?: { model?: string; reasoningEffort?: string };
	modelReroute?: { toModel?: string; at?: string };
	observedModel?: string;
	observedEffort?: string;
	observedModelAt?: string;
}

/** Picks the live model for a conversation: newer observed report beats stale reroute. */
export function resolveSessionObservedModel(page: ObservedModelSnapshot | undefined): {
	model?: string;
	effort?: string;
} {
	if (!page) return {};
	const obsModel = page.observedModel?.trim() || undefined;
	const obsEffort = page.observedEffort?.trim() || undefined;
	const rerouteModel = page.modelReroute?.toModel?.trim() || undefined;
	let model: string | undefined;
	if (obsModel && rerouteModel) {
		const obsMs = page.observedModelAt ? Date.parse(page.observedModelAt) : Number.NaN;
		const rrMs = page.modelReroute?.at ? Date.parse(page.modelReroute.at) : Number.NaN;
		model = Number.isFinite(rrMs) && Number.isFinite(obsMs) && rrMs > obsMs ? rerouteModel : obsModel;
	} else {
		model = obsModel || rerouteModel || page.settings?.model?.trim() || undefined;
	}
	const effort = obsEffort || page.settings?.reasoningEffort?.trim() || undefined;
	return { model, effort };
}

export interface CrewSeatModelDisplay {
	harness?: string;
	label: string;
	source: "observed" | "configured" | "unreported";
}

function humanModel(harness: string | undefined, raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	return harness ? agentModelDisplayLabel(harness, trimmed) : trimmed;
}

/**
 * Formats one crew seat's Agent · Model · Effort for runtime surfaces.
 * Prefers provider-observed facts; marks configured-only values explicitly;
 * falls back to "Not reported yet" instead of a bare "Default".
 */
export function formatCrewSeatModel(
	seat: Pick<CrewSeat, "harness" | "observedModel" | "observedEffort" | "configuredModel" | "configuredEffort"> | undefined,
	member: Pick<CrewMember, "harness" | "model" | "effort"> | undefined,
	t: TFunction,
): CrewSeatModelDisplay {
	const harness = seat?.harness || member?.harness || undefined;
	const agent = harness ? agentLabel(harness) : undefined;
	const obsModel = seat?.observedModel?.trim() || "";
	const obsEffort = seat?.observedEffort?.trim() || "";
	const cfgModel = seat?.configuredModel?.trim() || member?.model?.trim() || "";
	const cfgEffort = seat?.configuredEffort?.trim() || member?.effort?.trim() || "";

	if (obsModel || obsEffort) {
		const parts = [
			agent,
			obsModel ? humanModel(harness, obsModel) : undefined,
			obsEffort ? formatEffortLabel(obsEffort, t) : undefined,
		].filter(Boolean);
		return { harness, label: parts.join(" · "), source: "observed" };
	}

	if (cfgModel || cfgEffort) {
		const parts = [
			agent,
			cfgModel ? humanModel(harness, cfgModel) : undefined,
			cfgEffort ? formatEffortLabel(cfgEffort, t) : undefined,
		].filter(Boolean);
		return {
			harness,
			label: t("crew.model.configured", { label: parts.join(" · "), defaultValue: "{{label}} (configured)" }),
			source: "configured",
		};
	}

	const unreported = t("crew.model.notReported", "Not reported yet");
	return {
		harness,
		label: agent ? `${agent} · ${unreported}` : unreported,
		source: "unreported",
	};
}

/** Formats one member's static Crew Settings configuration (never runtime truth). */
export function formatCrewMemberConfig(
	member: Pick<CrewMember, "harness" | "model" | "effort">,
	t: TFunction,
): string {
	const harness = member.harness || undefined;
	const parts = [
		harness ? agentLabel(harness) : undefined,
		member.model?.trim() ? humanModel(harness, member.model) : undefined,
		member.effort?.trim() ? formatEffortLabel(member.effort, t) : undefined,
	].filter(Boolean);
	if (parts.length === 0) return t("crew.manage.projectDefault", "Project default");
	return parts.join(" · ");
}

/** Summarizes active seats' models for the crew session header. */
export function summarizeCrewJobModels(
	job: Pick<CrewJob, "seats">,
	members: readonly CrewMember[],
	t: TFunction,
): { harness?: string; label: string; title: string } {
	const byId = new Map(members.map((m) => [m.id, m]));
	const active = job.seats.filter((s) => !s.standby);
	const list = active.length > 0 ? active : job.seats;
	if (list.length === 0) {
		const fallback = t("crew.model.notReported", "Not reported yet");
		return { label: fallback, title: fallback };
	}
	const perSeat = list.map((seat) => {
		const member = byId.get(seat.memberId);
		const info = formatCrewSeatModel(seat, member, t);
		return { name: member?.name ?? seat.memberId, ...info };
	});
	const title = perSeat.map((item) => `${item.name}: ${item.label}`).join("\n");
	const uniqueLabels = [...new Set(perSeat.map((item) => item.label))];
	if (uniqueLabels.length === 1) {
		return { harness: perSeat[0]?.harness, label: uniqueLabels[0]!, title };
	}
	const primary = perSeat.find((item) => item.source === "observed") ?? perSeat[0]!;
	const others = uniqueLabels.length - 1;
	return {
		harness: primary.harness,
		label: t("crew.model.summaryMore", {
			primary: primary.label,
			count: others,
			defaultValue: "{{primary}} +{{count}}",
		}),
		title,
	};
}
