// Fork addition (Shell). Pure parser and selection helpers for answering
// pending agent questions inline on the Needs you page.

import type { ConversationActivity } from "../../types/conversation";
import type { NeedsYouItem } from "./needs-you";

type PropertyEntry = [string, Record<string, unknown>];

export interface NeedsYouQuestionOption {
	value: string;
	label: string;
	description?: string;
}

export type NeedsYouQuestionValueKind = "string" | "boolean" | "number" | "integer";

export type ParsedNeedsYouQuestion =
	| { kind: "none" }
	| {
			kind: "open_session";
			reason: "url" | "multi_step" | "complex";
			prompt: string;
	  }
	| {
			kind: "inline";
			requestId: string;
			prompt: string;
			fieldKey: string;
			otherFieldKey?: string;
			options: NeedsYouQuestionOption[];
			defaultOptionIndex: number;
			allowOther: boolean;
			required: boolean;
			valueKind: NeedsYouQuestionValueKind;
	  };

const QUESTION_FIELD_SCHEMES: ReadonlyArray<{ pattern: RegExp; promptInTitle: boolean; harness?: string }> = [
	{ pattern: /^question_(\d+)(_custom)?$/, promptInTitle: false },
	{ pattern: /^q(\d+)(_other)?$/, promptInTitle: true, harness: "agy" },
];

const CUSTOM_ANSWER_META_KEY = "_askUserQuestionCustomAnswer";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function humanize(value: string): string {
	return value.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());
}

function propertyLabel([name, property]: PropertyEntry): string {
	return typeof property.title === "string" && property.title.trim() ? property.title.trim() : humanize(name);
}

function extractOptions(property: Record<string, unknown>): NeedsYouQuestionOption[] {
	const source = Array.isArray(property.oneOf)
		? property.oneOf
		: Array.isArray(property.enum)
			? property.enum.map((value) => ({ const: value, title: String(value) }))
			: [];
	const options: NeedsYouQuestionOption[] = [];
	for (const entry of source) {
		if (!isRecord(entry) || typeof entry.const !== "string") continue;
		options.push({
			value: entry.const,
			label: typeof entry.title === "string" && entry.title.trim() ? entry.title : entry.const,
			description: typeof entry.description === "string" && entry.description.trim() ? entry.description : undefined,
		});
	}
	return options;
}

function otherAnswerFields(properties: readonly PropertyEntry[]): Map<string, string> {
	const names = new Set(properties.map(([name]) => name));
	const fields = new Map<string, string>();
	for (const [name, property] of properties) {
		const marker = isRecord(property._meta) ? property._meta[CUSTOM_ANSWER_META_KEY] : undefined;
		if (!isRecord(marker) || marker.isCustomAnswer !== true || typeof marker.questionId !== "string") continue;
		if (marker.questionId !== name && names.has(marker.questionId)) fields.set(marker.questionId, name);
	}
	return fields;
}

function matchQuestionGroups(
	properties: readonly PropertyEntry[],
	harness: string | undefined,
): { groups: PropertyEntry[][]; promptInTitle: boolean } | undefined {
	if (properties.length === 0) return undefined;
	for (const scheme of QUESTION_FIELD_SCHEMES) {
		if (scheme.harness !== undefined && scheme.harness !== harness) continue;
		const groups = new Map<number, { question?: PropertyEntry; custom?: PropertyEntry }>();
		let matched = true;
		for (const entry of properties) {
			const result = scheme.pattern.exec(entry[0]);
			if (!result) {
				matched = false;
				break;
			}
			const index = Number(result[1]);
			const group = groups.get(index) ?? {};
			if (result[2]) group.custom = entry;
			else group.question = entry;
			groups.set(index, group);
		}
		if (!matched) continue;
		const ordered: PropertyEntry[][] = [];
		let complete = true;
		for (const [, group] of [...groups.entries()].sort(([left], [right]) => left - right)) {
			if (!group.question) {
				complete = false;
				break;
			}
			ordered.push(group.custom ? [group.question, group.custom] : [group.question]);
		}
		if (complete && ordered.length > 0) return { groups: ordered, promptInTitle: scheme.promptInTitle };
	}
	return undefined;
}

function fallbackPrompt(activity: ConversationActivity): string {
	const schema = activity.detail?.schema;
	return activity.detail?.message?.trim() || schema?.title?.trim() || activity.summary?.trim() || "";
}

function questionPrompt(
	entry: PropertyEntry,
	message: string | undefined,
	promptInTitle: boolean,
	summary: string | undefined,
): string {
	const description = typeof entry[1].description === "string" ? entry[1].description.trim() : "";
	const title = typeof entry[1].title === "string" ? entry[1].title.trim() : "";
	const msg = message?.trim() ?? "";
	if (promptInTitle) return title || description || msg || summary?.trim() || propertyLabel(entry);
	return description || msg || title || summary?.trim() || propertyLabel(entry);
}

/**
 * Parses a pending `user_input` conversation activity into either an inline
 * single-question card or an open-session fallback for multi-step / complex forms.
 */
export function parseNeedsYouQuestion(
	activity: ConversationActivity | undefined,
	harness?: string,
): ParsedNeedsYouQuestion {
	if (!activity || activity.activityKind !== "user_input" || activity.status !== "pending") {
		return { kind: "none" };
	}

	const basePrompt = fallbackPrompt(activity);

	if (activity.detail?.inputMode === "url") {
		return { kind: "open_session", reason: "url", prompt: basePrompt };
	}

	if (!activity.requestId) {
		return { kind: "open_session", reason: "complex", prompt: basePrompt };
	}

	const schema = activity.detail?.schema;
	const rawProperties = schema?.properties ?? {};
	const properties: PropertyEntry[] = Object.entries(rawProperties).filter((entry): entry is PropertyEntry =>
		isRecord(entry[1]),
	);

	if (properties.length === 0) {
		return {
			kind: "inline",
			requestId: activity.requestId,
			prompt: basePrompt,
			fieldKey: "answer",
			options: [],
			defaultOptionIndex: 0,
			allowOther: true,
			required: true,
			valueKind: "string",
		};
	}

	const matched = matchQuestionGroups(properties, harness);
	if (matched) {
		if (matched.groups.length > 1) {
			const first = matched.groups[0]?.[0];
			const prompt = first
				? questionPrompt(first, activity.detail?.message, matched.promptInTitle, activity.summary)
				: basePrompt;
			return { kind: "open_session", reason: "multi_step", prompt };
		}
		const group = matched.groups[0];
		const primary = group[0];
		const custom = group[1];
		if (!primary) return { kind: "open_session", reason: "complex", prompt: basePrompt };
		const prompt = questionPrompt(primary, activity.detail?.message, matched.promptInTitle, activity.summary);
		return buildInlineFromEntry(
			activity.requestId,
			prompt,
			primary,
			custom?.[0],
			schema?.required,
		);
	}

	const markedOthers = otherAnswerFields(properties);
	const otherNames = new Set(markedOthers.values());
	const primaryEntries = properties.filter(([name]) => !otherNames.has(name));

	if (primaryEntries.length > 1) {
		return { kind: "open_session", reason: "multi_step", prompt: basePrompt };
	}

	const primary = primaryEntries[0];
	if (!primary) return { kind: "open_session", reason: "complex", prompt: basePrompt };
	const prompt = basePrompt || questionPrompt(primary, activity.detail?.message, false, activity.summary);
	return buildInlineFromEntry(
		activity.requestId,
		prompt,
		primary,
		markedOthers.get(primary[0]),
		schema?.required,
	);
}

function buildInlineFromEntry(
	requestId: string,
	prompt: string,
	[fieldKey, property]: PropertyEntry,
	otherFieldKey: string | undefined,
	requiredFields: readonly string[] | undefined,
): ParsedNeedsYouQuestion {
	const propType = property.type;
	if (propType === "array" || propType === "object") {
		return { kind: "open_session", reason: "complex", prompt };
	}

	const required = Boolean(requiredFields?.includes(fieldKey));

	if (propType === "boolean") {
		const defaultVal = typeof property.default === "boolean" ? property.default : true;
		return {
			kind: "inline",
			requestId,
			prompt,
			fieldKey,
			options: [
				{ value: "true", label: "Yes" },
				{ value: "false", label: "No" },
			],
			defaultOptionIndex: defaultVal ? 0 : 1,
			allowOther: false,
			required,
			valueKind: "boolean",
		};
	}

	const valueKind: NeedsYouQuestionValueKind =
		propType === "integer" ? "integer" : propType === "number" ? "number" : "string";
	const options = extractOptions(property);
	const defaultIdx =
		typeof property.default === "string"
			? Math.max(0, options.findIndex((option) => option.value === property.default))
			: 0;

	return {
		kind: "inline",
		requestId,
		prompt,
		fieldKey,
		otherFieldKey,
		options,
		defaultOptionIndex: defaultIdx,
		allowOther: valueKind === "string" && (Boolean(otherFieldKey) || options.length === 0 || !Array.isArray(property.enum)),
		required,
		valueKind,
	};
}

export function buildNeedsYouAnswerContent(
	question: Extract<ParsedNeedsYouQuestion, { kind: "inline" }>,
	selection: { selectedOptionIndex: number; customText: string },
): Record<string, unknown> | null {
	const trimmed = selection.customText.trim();
	if (trimmed.length > 0) {
		if (question.valueKind === "number" || question.valueKind === "integer") {
			const parsed = Number(trimmed);
			if (!Number.isFinite(parsed)) return null;
			return { [question.fieldKey]: question.valueKind === "integer" ? Math.trunc(parsed) : parsed };
		}
		const key = question.otherFieldKey ?? question.fieldKey;
		return { [key]: trimmed };
	}

	const picked = question.options[selection.selectedOptionIndex];
	if (!picked) return null;

	if (question.valueKind === "boolean") {
		return { [question.fieldKey]: picked.value === "true" };
	}
	return { [question.fieldKey]: picked.value };
}

export function resolveActiveNeedsYouIndex(
	items: readonly NeedsYouItem[],
	selectedId: string | null,
	fallbackIndex: number,
): number {
	if (items.length === 0) return -1;
	if (selectedId) {
		const idx = items.findIndex((item) => item.id === selectedId);
		if (idx !== -1) return idx;
	}
	return Math.max(0, Math.min(fallbackIndex, items.length - 1));
}
