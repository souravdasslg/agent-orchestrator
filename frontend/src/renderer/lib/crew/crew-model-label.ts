// Fork addition (Crew). Words the agent, model and effort a provider reported, or the marked configured choice.
import type { TFunction } from "i18next";
import { agentModelDisplayLabel } from "../agent-model-choices";
import { agentLabel } from "../agent-options";
import { claudeModelName } from "../cloud-model-catalog";
import { formatEffortLabel } from "../effort-label";
import type { ConversationSnapshot } from "../../types/conversation";
import type { CrewMember, CrewSeat } from "../../types/crew";

export type ObservedModelSnapshot = Partial<Pick<ConversationSnapshot, "settings" | "modelReroute" | "observedModel" | "observedEffort" | "observedModelAt">>;

function timeOf(at: string | undefined): number {
	return Date.parse(at ?? "") || 0;
}

/** Picks the live model for a conversation: a reroute counts until a newer provider report, even one that names no model. */
export function resolveSessionObservedModel(page: ObservedModelSnapshot | undefined): {
	model?: string;
	effort?: string;
} {
	if (!page) return {};
	const reported = page.observedModel?.trim() || undefined;
	const rerouted = page.modelReroute?.toModel?.trim() || undefined;
	const hasReport = Boolean(reported || page.observedEffort || page.observedModelAt);
	const rerouteWins = rerouted && (!hasReport || timeOf(page.modelReroute?.at) > timeOf(page.observedModelAt));
	return {
		model: (rerouteWins ? rerouted : reported) || page.settings?.model?.trim() || undefined,
		effort: page.observedEffort?.trim() || page.settings?.reasoningEffort?.trim() || undefined,
	};
}

export interface CrewSeatModelDisplay {
	harness?: string;
	label: string;
	source: "observed" | "configured" | "unreported";
}

function humanModel(harness: string | undefined, raw: string): string {
	return (harness === "claude-code" && claudeModelName(raw)) || agentModelDisplayLabel(harness, raw);
}

/** A model and effort as one label, such as "Opus 5.6 · High". */
export function describeModel(harness: string | undefined, model: string | undefined, effort: string | undefined, t: TFunction): string {
	return [model && humanModel(harness, model), effort && formatEffortLabel(effort, t)].filter(Boolean).join(" · ");
}

/** Formats one crew seat's Agent · Model · Effort: what the provider reported, then the configured choice for the rest. */
export function formatCrewSeatModel(
	seat: Pick<CrewSeat, "harness" | "observedModel" | "observedEffort" | "configuredModel" | "configuredEffort"> | undefined,
	member: Pick<CrewMember, "harness" | "model" | "effort"> | undefined,
	t: TFunction,
): CrewSeatModelDisplay {
	const harness = seat?.harness || member?.harness || undefined;
	const config = !member?.harness || member.harness === harness ? member : undefined;
	const seenModel = seat?.observedModel?.trim();
	const seenEffort = seat?.observedEffort?.trim();
	const model = seenModel || seat?.configuredModel?.trim() || config?.model?.trim();
	const effort = seenEffort || seat?.configuredEffort?.trim() || config?.effort?.trim();
	const words = (parts: Array<string | undefined>) => parts.filter(Boolean).join(" · ");
	const agent = harness ? agentLabel(harness) : undefined;
	const configured = (label: string) => t("crew.model.configured", { label });

	if (seenModel || seenEffort) {
		const modelLabel = describeModel(harness, model, undefined, t);
		const effortLabel = describeModel(harness, undefined, effort, t);
		const label = words([
			agent,
			modelLabel && !seenModel ? configured(modelLabel) : modelLabel,
			effortLabel && !seenEffort ? configured(effortLabel) : effortLabel,
		]);
		return { harness, label, source: "observed" };
	}
	if (model || effort) return { harness, label: configured(words([agent, describeModel(harness, model, effort, t)])), source: "configured" };
	const label = words([agent, t("crew.model.notReported")]);
	return { harness, label, source: "unreported" };
}

/** Formats one member's saved Crew Settings choice (never what is running). */
export function formatCrewMemberConfig(member: Pick<CrewMember, "harness" | "model" | "effort">, t: TFunction): string {
	const harness = member.harness || undefined;
	return (
		[harness && agentLabel(harness), describeModel(harness, member.model?.trim(), member.effort?.trim(), t)].filter(Boolean).join(" · ") ||
		t("crew.manage.projectDefault")
	);
}
