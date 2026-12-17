// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ConversationActivity } from "../../types/conversation";
import type { NeedsYouItem } from "./needs-you";
import {
	buildNeedsYouAnswerContent,
	parseNeedsYouQuestion,
	resolveActiveNeedsYouIndex,
} from "./needs-you-question";

function makeActivity(overrides: Partial<ConversationActivity> = {}): ConversationActivity {
	return {
		id: "act-1",
		kind: "activity",
		sequence: 10,
		revision: 1,
		createdAt: "2026-12-17T10:00:00Z",
		activityKind: "user_input",
		status: "pending",
		summary: "Agent asked a question",
		requestId: "req-1",
		...overrides,
	};
}

describe("parseNeedsYouQuestion", () => {
	it("returns none when no pending user_input activity exists", () => {
		expect(parseNeedsYouQuestion(undefined)).toEqual({ kind: "none" });
		expect(parseNeedsYouQuestion(makeActivity({ status: "resolved" }))).toEqual({ kind: "none" });
		expect(parseNeedsYouQuestion(makeActivity({ activityKind: "approval" }))).toEqual({ kind: "none" });
	});

	it("parses a single Claude ACP question with oneOf options, descriptions, and custom Other field", () => {
		const parsed = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					message: "Keep the old cookie name, so people who are signed in stay signed in?",
					schema: {
						properties: {
							question_1: {
								type: "string",
								title: "Cookie name",
								description: "Keep the old cookie name, so people who are signed in stay signed in?",
								oneOf: [
									{ const: "keep", title: "Keep the old name (Recommended)", description: "No one is signed out" },
									{ const: "new", title: "Use a new name", description: "Everyone signs in again" },
									{ const: "both", title: "Keep both for 30 days", description: "Then switch" },
								],
							},
							question_1_custom: {
								type: "string",
								title: "Other",
								_meta: {
									_askUserQuestionCustomAnswer: { isCustomAnswer: true, questionId: "question_1" },
								},
							},
						},
						required: ["question_1"],
					},
				},
			}),
			"claude-code",
		);

		expect(parsed).toEqual({
			kind: "inline",
			requestId: "req-1",
			prompt: "Keep the old cookie name, so people who are signed in stay signed in?",
			fieldKey: "question_1",
			otherFieldKey: "question_1_custom",
			options: [
				{ value: "keep", label: "Keep the old name (Recommended)", description: "No one is signed out" },
				{ value: "new", label: "Use a new name", description: "Everyone signs in again" },
				{ value: "both", label: "Keep both for 30 days", description: "Then switch" },
			],
			defaultOptionIndex: 0,
			allowOther: true,
			required: true,
			valueKind: "string",
		});
	});

	it("falls back to open_session for multi-question forms, URL input requests, and multi-select arrays", () => {
		const multi = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					message: "Two questions",
					schema: {
						properties: {
							question_1: { type: "string", description: "First question?", enum: ["A", "B"] },
							question_2: { type: "string", description: "Second question?", enum: ["C", "D"] },
						},
					},
				},
			}),
			"claude-code",
		);
		expect(multi).toEqual({ kind: "open_session", reason: "multi_step", prompt: "First question?" });

		const urlReq = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					inputMode: "url",
					url: "https://example.test/auth",
					message: "Authorize external tool",
				},
			}),
		);
		expect(urlReq).toEqual({ kind: "open_session", reason: "url", prompt: "Authorize external tool" });

		const multiSelect = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					message: "Pick multiple",
					schema: {
						properties: {
							question_1: {
								type: "array",
								items: { anyOf: [{ const: "a", title: "A" }] },
							},
						},
					},
				},
			}),
		);
		expect(multiSelect).toEqual({ kind: "open_session", reason: "complex", prompt: "Pick multiple" });
	});

	it("parses Antigravity q1/q1_other with prompt in title and generic single-field schemas", () => {
		const agy = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					message: "The agent has 1 question.",
					schema: {
						properties: {
							q1: { type: "string", title: "Pick target branch", enum: ["main", "release"] },
							q1_other: { type: "string", title: "Other" },
						},
					},
				},
			}),
			"agy",
		);
		expect(agy).toMatchObject({
			kind: "inline",
			prompt: "Pick target branch",
			fieldKey: "q1",
			otherFieldKey: "q1_other",
			options: [
				{ value: "main", label: "main" },
				{ value: "release", label: "release" },
			],
		});

		const boolQ = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					message: "Continue with migration?",
					schema: { properties: { confirm: { type: "boolean", default: false } } },
				},
			}),
		);
		expect(boolQ).toMatchObject({
			kind: "inline",
			fieldKey: "confirm",
			defaultOptionIndex: 1,
			allowOther: false,
			valueKind: "boolean",
		});
	});
});

describe("buildNeedsYouAnswerContent", () => {
	it("sends custom answer under otherFieldKey when typed, else selected option under fieldKey", () => {
		const parsed = parseNeedsYouQuestion(
			makeActivity({
				detail: {
					message: "Cookie?",
					schema: {
						properties: {
							question_1: {
								type: "string",
								oneOf: [
									{ const: "keep", title: "Keep" },
									{ const: "new", title: "New" },
								],
							},
							question_1_custom: { type: "string" },
						},
					},
				},
			}),
		);
		if (parsed.kind !== "inline") throw new Error("expected inline");

		expect(buildNeedsYouAnswerContent(parsed, { selectedOptionIndex: 1, customText: "" })).toEqual({
			question_1: "new",
		});
		expect(buildNeedsYouAnswerContent(parsed, { selectedOptionIndex: 0, customText: "  use v2 cookie  " })).toEqual({
			question_1_custom: "use v2 cookie",
		});
	});
});

describe("resolveActiveNeedsYouIndex", () => {
	const items = [
		{ id: "a" },
		{ id: "b" },
		{ id: "c" },
	] as NeedsYouItem[];

	it("tracks selected item by id and clamps fallback index when removed", () => {
		expect(resolveActiveNeedsYouIndex([], null, 0)).toBe(-1);
		expect(resolveActiveNeedsYouIndex(items, null, 0)).toBe(0);
		expect(resolveActiveNeedsYouIndex(items, "b", 0)).toBe(1);
		expect(resolveActiveNeedsYouIndex(items, "missing", 1)).toBe(1);
		expect(resolveActiveNeedsYouIndex(items, "missing", 10)).toBe(2);
	});
});
