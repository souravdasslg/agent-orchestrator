export type SpecStatus = "idea" | "planned" | "building" | "shipped" | "changed" | "retired";

export type SpecErrorCode =
	| "SPEC_FRONTMATTER_MISSING"
	| "SPEC_FRONTMATTER_UNCLOSED"
	| "SPEC_FRONTMATTER_INVALID"
	| "SPEC_ID_MISSING"
	| "SPEC_ID_INVALID"
	| "SPEC_TITLE_MISSING"
	| "SPEC_STATUS_INVALID"
	| "SPEC_LINK_INVALID"
	| "SPEC_REQUIREMENT_ID_INVALID"
	| "SPEC_REQUIREMENT_DUPLICATE"
	| "SPEC_REQUIREMENT_TEXT_EMPTY"
	| "SPEC_PATH_INVALID";

export interface SpecParseError {
	code: SpecErrorCode;
	message: string;
	line?: number;
}

export interface SpecRequirement {
	id: string;
	text: string;
}

export interface SpecSection {
	heading: string;
	body: string;
}

export interface SpecDoc {
	id: string;
	title: string;
	status: SpecStatus;
	owner?: string;
	part_of?: string;
	needs: string[];
	replaces: string[];
	preamble?: string;
	why: string;
	requirements: SpecRequirement[];
	not_in_feature: string;
	extra_sections: SpecSection[];
}

export type SpecParseResult =
	| { ok: true; doc: SpecDoc }
	| { ok: false; error: SpecParseError };

const VALID_STATUSES: ReadonlySet<string> = new Set([
	"idea",
	"planned",
	"building",
	"shipped",
	"changed",
	"retired",
]);

const FEATURE_ID_RE = /^F-([1-9][0-9]*)$/;
const REQUIREMENT_ID_RE = /^R-([1-9][0-9]*)$/;
const SLUG_SEGMENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONTMATTER_KEY_RE = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/;
const H2_HEADING_RE = /^##[ \t]+(.+?)[ \t]*$/;
const BULLET_RE = /^[-*][ \t]+(.*)$/;

export function isValidSpecStatus(value: string): value is SpecStatus {
	return VALID_STATUSES.has(value);
}

export function parseFeatureId(id: string): number | null {
	const match = FEATURE_ID_RE.exec(id.trim());
	if (!match) return null;
	const num = Number.parseInt(match[1] ?? "", 10);
	return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

export function parseRequirementId(id: string): number | null {
	const match = REQUIREMENT_ID_RE.exec(id.trim());
	if (!match) return null;
	const num = Number.parseInt(match[1] ?? "", 10);
	return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

export function formatFeatureId(n: number): string {
	return `F-${n}`;
}

export function formatRequirementId(n: number): string {
	return `R-${n}`;
}

export function nextFeatureId(highest: number): string {
	return formatFeatureId(Math.max(0, highest) + 1);
}

export function nextRequirementId(highest: number): string {
	return formatRequirementId(Math.max(0, highest) + 1);
}

export function slugifySpecName(text: string): string {
	const slug = text
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug || "feature";
}

export function featureFilePath(area: string, slug: string): string {
	return `specs/features/${area}/${slug}.md`;
}

export function validateFeaturePath(
	relPath: string,
): { ok: true; area: string; slug: string } | { ok: false; error: SpecParseError } {
	const cleaned = relPath.trim().replaceAll("\\", "/");
	if (!cleaned || cleaned.startsWith("/") || cleaned.includes("..")) {
		return {
			ok: false,
			error: {
				code: "SPEC_PATH_INVALID",
				message: "spec path must be relative under specs/features/<area>/<slug>.md",
			},
		};
	}
	const parts = cleaned.split("/");
	if (parts.length !== 4 || parts[0] !== "specs" || parts[1] !== "features" || !parts[3]?.endsWith(".md")) {
		return {
			ok: false,
			error: {
				code: "SPEC_PATH_INVALID",
				message: "spec path must match specs/features/<area>/<slug>.md",
			},
		};
	}
	const area = parts[2] ?? "";
	const slug = (parts[3] ?? "").slice(0, -3);
	if (!SLUG_SEGMENT_RE.test(area) || !SLUG_SEGMENT_RE.test(slug)) {
		return {
			ok: false,
			error: {
				code: "SPEC_PATH_INVALID",
				message: "area and slug must use lowercase letters, digits, and hyphens",
			},
		};
	}
	return { ok: true, area, slug };
}

export function parseSpecMarkdown(content: string): SpecParseResult {
	const normalized = (content.startsWith("\uFEFF") ? content.slice(1) : content).replace(/\r\n/g, "\n");
	const lines = normalized.split("\n");

	if (lines.length === 0 || (lines[0] ?? "").replace(/[ \t]+$/, "") !== "---") {
		return {
			ok: false,
			error: {
				code: "SPEC_FRONTMATTER_MISSING",
				message: "missing opening frontmatter delimiter",
				line: 1,
			},
		};
	}

	let closeIdx = -1;
	for (let i = 1; i < lines.length; i += 1) {
		if ((lines[i] ?? "").replace(/[ \t]+$/, "") === "---") {
			closeIdx = i;
			break;
		}
	}
	if (closeIdx === -1) {
		return {
			ok: false,
			error: {
				code: "SPEC_FRONTMATTER_UNCLOSED",
				message: "unclosed frontmatter delimiter",
				line: 1,
			},
		};
	}

	const doc: SpecDoc = {
		id: "",
		title: "",
		status: "" as SpecStatus,
		needs: [],
		replaces: [],
		why: "",
		requirements: [],
		not_in_feature: "",
		extra_sections: [],
	};

	const fmErr = parseFrontmatter(lines.slice(1, closeIdx), doc);
	if (fmErr) return { ok: false, error: fmErr };

	const valErr = validateFrontmatter(doc);
	if (valErr) return { ok: false, error: valErr };

	const bodyErr = parseBody(lines.slice(closeIdx + 1), closeIdx + 2, doc);
	if (bodyErr) return { ok: false, error: bodyErr };

	return { ok: true, doc };
}

function parseFrontmatter(lines: string[], doc: SpecDoc): SpecParseError | null {
	let i = 0;
	while (i < lines.length) {
		const rawLine = lines[i] ?? "";
		const lineNum = i + 2;
		const trimmed = rawLine.trim();
		if (trimmed === "" || trimmed.startsWith("#")) {
			i += 1;
			continue;
		}
		if (rawLine.startsWith(" ") || rawLine.startsWith("\t")) {
			return {
				code: "SPEC_FRONTMATTER_INVALID",
				message: "unexpected indentation in frontmatter",
				line: lineNum,
			};
		}
		const match = FRONTMATTER_KEY_RE.exec(rawLine);
		if (!match) {
			return {
				code: "SPEC_FRONTMATTER_INVALID",
				message: "invalid frontmatter entry",
				line: lineNum,
			};
		}
		const key = match[1] ?? "";
		const val = (match[2] ?? "").trim();

		if (key === "needs" || key === "replaces") {
			const res = parseListField(lines, i, val, lineNum);
			if (!res.ok) return res.error;
			if (key === "needs") doc.needs = res.items;
			else doc.replaces = res.items;
			i = res.nextIdx;
			continue;
		}

		if (key === "id" || key === "title" || key === "status" || key === "owner" || key === "part_of") {
			const nextLine = lines[i + 1] ?? "";
			if (val === "" && i + 1 < lines.length && (nextLine.startsWith(" ") || nextLine.startsWith("\t"))) {
				return {
					code: "SPEC_FRONTMATTER_INVALID",
					message: `scalar field "${key}" cannot have indented block`,
					line: lineNum,
				};
			}
			const scalar = parseScalar(val, lineNum);
			if (!scalar.ok) return scalar.error;
			if (key === "id") doc.id = scalar.value;
			else if (key === "title") doc.title = scalar.value;
			else if (key === "status") doc.status = scalar.value as SpecStatus;
			else if (key === "owner" && scalar.value) doc.owner = scalar.value;
			else if (key === "part_of" && scalar.value) doc.part_of = scalar.value;
			i += 1;
			continue;
		}

		i += 1;
		while (i < lines.length) {
			const next = lines[i] ?? "";
			if (next.trim() === "" || next.startsWith(" ") || next.startsWith("\t")) {
				i += 1;
				continue;
			}
			break;
		}
	}
	return null;
}

function parseListField(
	lines: string[],
	idx: number,
	rawVal: string,
	lineNum: number,
): { ok: true; items: string[]; nextIdx: number } | { ok: false; error: SpecParseError } {
	if (rawVal !== "") {
		if (!rawVal.startsWith("[") || !rawVal.endsWith("]")) {
			return {
				ok: false,
				error: {
					code: "SPEC_FRONTMATTER_INVALID",
					message: "list field must be an inline array or indented block list",
					line: lineNum,
				},
			};
		}
		const inner = rawVal.slice(1, -1).trim();
		if (inner === "") {
			return { ok: true, items: [], nextIdx: idx + 1 };
		}
		const split = splitInlineArray(inner, lineNum);
		if (!split.ok) return split;
		const items: string[] = [];
		for (const rawItem of split.items) {
			const scalar = parseScalar(rawItem.trim(), lineNum);
			if (!scalar.ok) return scalar;
			if (scalar.value !== "") items.push(scalar.value);
		}
		return { ok: true, items, nextIdx: idx + 1 };
	}

	const items: string[] = [];
	let next = idx + 1;
	while (next < lines.length) {
		const line = lines[next] ?? "";
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith("#")) {
			next += 1;
			continue;
		}
		if (!line.startsWith(" ") && !line.startsWith("\t")) {
			break;
		}
		if (!trimmed.startsWith("- ") && trimmed !== "-") {
			return {
				ok: false,
				error: {
					code: "SPEC_FRONTMATTER_INVALID",
					message: "expected list item starting with '- '",
					line: next + 2,
				},
			};
		}
		const itemRaw = trimmed.slice(1).trim();
		const scalar = parseScalar(itemRaw, next + 2);
		if (!scalar.ok) return scalar;
		if (scalar.value !== "") items.push(scalar.value);
		next += 1;
	}
	return { ok: true, items, nextIdx: next };
}

function splitInlineArray(
	inner: string,
	lineNum: number,
): { ok: true; items: string[] } | { ok: false; error: SpecParseError } {
	const items: string[] = [];
	let cur = "";
	let quote: "" | '"' | "'" = "";
	let escaped = false;

	for (let i = 0; i < inner.length; i += 1) {
		const ch = inner[i] ?? "";
		if (quote !== "") {
			cur += ch;
			if (quote === '"' && escaped) {
				escaped = false;
				continue;
			}
			if (quote === '"' && ch === "\\") {
				escaped = true;
				continue;
			}
			if (ch === quote) quote = "";
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			cur += ch;
			continue;
		}
		if (ch === "[" || ch === "]") {
			return {
				ok: false,
				error: {
					code: "SPEC_FRONTMATTER_INVALID",
					message: "nested brackets are not allowed in inline list",
					line: lineNum,
				},
			};
		}
		if (ch === ",") {
			items.push(cur);
			cur = "";
			continue;
		}
		cur += ch;
	}
	if (quote !== "") {
		return {
			ok: false,
			error: {
				code: "SPEC_FRONTMATTER_INVALID",
				message: "unterminated quote in inline list",
				line: lineNum,
			},
		};
	}
	items.push(cur);
	return { ok: true, items };
}

function parseScalar(
	raw: string,
	lineNum: number,
): { ok: true; value: string } | { ok: false; error: SpecParseError } {
	const value = raw.trim();
	if (value === "" || value === "~" || value === "null" || value === "Null" || value === "NULL") {
		return { ok: true, value: "" };
	}
	if (value.startsWith('"') || value.startsWith("'")) {
		const quote = value[0] ?? '"';
		if (value.length < 2 || !value.endsWith(quote)) {
			return {
				ok: false,
				error: {
					code: "SPEC_FRONTMATTER_INVALID",
					message: "unterminated quoted string",
					line: lineNum,
				},
			};
		}
		const inner = value.slice(1, -1);
		if (quote === "'") {
			return { ok: true, value: inner.replaceAll("''", "'") };
		}
		let out = "";
		for (let i = 0; i < inner.length; i += 1) {
			const ch = inner[i] ?? "";
			if (ch !== "\\") {
				out += ch;
				continue;
			}
			const next = inner[i + 1];
			if (next == null) {
				return {
					ok: false,
					error: {
						code: "SPEC_FRONTMATTER_INVALID",
						message: "dangling escape in quoted string",
						line: lineNum,
					},
				};
			}
			i += 1;
			if (next === "n") out += "\n";
			else if (next === "t") out += "\t";
			else if (next === '"' || next === "\\" || next === "/") out += next;
			else {
				return {
					ok: false,
					error: {
						code: "SPEC_FRONTMATTER_INVALID",
						message: "unsupported escape sequence in quoted string",
						line: lineNum,
					},
				};
			}
		}
		return { ok: true, value: out };
	}
	if (/^[[{&*!|>]/.test(value)) {
		return {
			ok: false,
			error: {
				code: "SPEC_FRONTMATTER_INVALID",
				message: "unexpected YAML indicator for scalar value",
				line: lineNum,
			},
		};
	}
	return { ok: true, value };
}

function validateFrontmatter(doc: SpecDoc): SpecParseError | null {
	if (!doc.id.trim()) {
		return { code: "SPEC_ID_MISSING", message: "frontmatter id is required" };
	}
	if (parseFeatureId(doc.id) == null) {
		return { code: "SPEC_ID_INVALID", message: `invalid feature id "${doc.id}"` };
	}
	if (!doc.title.trim()) {
		return { code: "SPEC_TITLE_MISSING", message: "frontmatter title is required" };
	}
	if (!isValidSpecStatus(doc.status)) {
		return { code: "SPEC_STATUS_INVALID", message: `invalid status "${doc.status}"` };
	}
	if (doc.part_of) {
		if (parseFeatureId(doc.part_of) == null || doc.part_of === doc.id) {
			return { code: "SPEC_LINK_INVALID", message: `invalid part_of link "${doc.part_of}"` };
		}
	}
	const needs = validateLinkList(doc.id, doc.needs, "needs");
	if (!needs.ok) return needs.error;
	doc.needs = needs.items;

	const replaces = validateLinkList(doc.id, doc.replaces, "replaces");
	if (!replaces.ok) return replaces.error;
	doc.replaces = replaces.items;

	return null;
}

function validateLinkList(
	selfId: string,
	items: string[],
	field: string,
): { ok: true; items: string[] } | { ok: false; error: SpecParseError } {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of items) {
		const id = raw.trim();
		if (parseFeatureId(id) == null || id === selfId) {
			return {
				ok: false,
				error: { code: "SPEC_LINK_INVALID", message: `invalid ${field} link "${raw}"` },
			};
		}
		if (seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return { ok: true, items: out };
}

interface RawSection {
	heading: string;
	startLine: number;
	lines: string[];
}

function parseBody(lines: string[], startLine: number, doc: SpecDoc): SpecParseError | null {
	const preambleLines: string[] = [];
	const sections: RawSection[] = [];
	let current: RawSection | null = null;
	let fenceChar = "";
	let fenceLen = 0;

	for (let idx = 0; idx < lines.length; idx += 1) {
		const line = lines[idx] ?? "";
		const trimmed = line.trim();
		if (fenceChar === "") {
			const open = openingFence(trimmed);
			if (open) {
				fenceChar = open.char;
				fenceLen = open.len;
			} else {
				const heading = H2_HEADING_RE.exec(line);
				if (heading) {
					current = {
						heading: (heading[1] ?? "").trim(),
						startLine: startLine + idx,
						lines: [],
					};
					sections.push(current);
					continue;
				}
			}
		} else if (isClosingFence(trimmed, fenceChar, fenceLen)) {
			fenceChar = "";
			fenceLen = 0;
		}

		if (current == null) preambleLines.push(line);
		else current.lines.push(line);
	}

	const preamble = preambleLines.join("\n").trim();
	if (preamble) doc.preamble = preamble;

	for (const sec of sections) {
		const key = sec.heading.toLowerCase();
		if (key === "why") {
			doc.why = sec.lines.join("\n").trim();
		} else if (key === "requirements") {
			const reqs = parseRequirements(sec.lines, sec.startLine + 1);
			if (!reqs.ok) return reqs.error;
			doc.requirements = reqs.items;
		} else if (key === "not in this feature") {
			doc.not_in_feature = sec.lines.join("\n").trim();
		} else {
			doc.extra_sections.push({
				heading: sec.heading,
				body: sec.lines.join("\n").trim(),
			});
		}
	}
	return null;
}

function openingFence(trimmed: string): { char: string; len: number } | null {
	if (trimmed.length < 3) return null;
	const ch = trimmed[0];
	if (ch !== "`" && ch !== "~") return null;
	let n = 0;
	while (n < trimmed.length && trimmed[n] === ch) n += 1;
	return n >= 3 ? { char: ch, len: n } : null;
}

function isClosingFence(trimmed: string, ch: string, minLen: number): boolean {
	if (trimmed.length < minLen) return false;
	for (let i = 0; i < trimmed.length; i += 1) {
		if (trimmed[i] !== ch) return false;
	}
	return true;
}

function parseRequirements(
	lines: string[],
	startLine: number,
): { ok: true; items: SpecRequirement[] } | { ok: false; error: SpecParseError } {
	const reqs: SpecRequirement[] = [];
	const seen = new Set<string>();

	for (let idx = 0; idx < lines.length; idx += 1) {
		const line = lines[idx] ?? "";
		const lineNum = startLine + idx;
		if (line.trim() === "") continue;

		if ((line.startsWith(" ") || line.startsWith("\t")) && reqs.length > 0) {
			const last = reqs[reqs.length - 1];
			if (last) last.text += `\n${line.trim()}`;
			continue;
		}

		const bullet = BULLET_RE.exec(line);
		if (!bullet) {
			return {
				ok: false,
				error: {
					code: "SPEC_REQUIREMENT_ID_INVALID",
					message: "requirement entry must be a bullet starting with '- R-n '",
					line: lineNum,
				},
			};
		}

		const body = (bullet[1] ?? "").trim();
		const [token, rest] = splitFirstToken(body);
		if (parseRequirementId(token) == null) {
			return {
				ok: false,
				error: {
					code: "SPEC_REQUIREMENT_ID_INVALID",
					message: `invalid requirement id "${token}"`,
					line: lineNum,
				},
			};
		}
		if (!rest.trim()) {
			return {
				ok: false,
				error: {
					code: "SPEC_REQUIREMENT_TEXT_EMPTY",
					message: `requirement ${token} has empty text`,
					line: lineNum,
				},
			};
		}
		if (seen.has(token)) {
			return {
				ok: false,
				error: {
					code: "SPEC_REQUIREMENT_DUPLICATE",
					message: `duplicate requirement id ${token}`,
					line: lineNum,
				},
			};
		}
		seen.add(token);
		reqs.push({ id: token, text: rest.trim() });
	}
	return { ok: true, items: reqs };
}

function splitFirstToken(s: string): [string, string] {
	for (let i = 0; i < s.length; i += 1) {
		if (s[i] === " " || s[i] === "\t") {
			return [s.slice(0, i), s.slice(i + 1).trim()];
		}
	}
	return [s, ""];
}

export function formatSpecMarkdown(doc: SpecDoc): string {
	const out: string[] = [
		"---",
		`id: ${formatScalar(doc.id)}`,
		`title: ${formatScalar(doc.title)}`,
		`status: ${formatScalar(doc.status)}`,
	];
	if (doc.owner) out.push(`owner: ${formatScalar(doc.owner)}`);
	if (doc.part_of) out.push(`part_of: ${formatScalar(doc.part_of)}`);
	if (doc.needs.length > 0) out.push(`needs: [${doc.needs.join(", ")}]`);
	if (doc.replaces.length > 0) out.push(`replaces: [${doc.replaces.join(", ")}]`);
	out.push("---");

	const sections: string[] = [];
	if (doc.preamble?.trim()) sections.push(doc.preamble.trim());
	if (doc.why.trim()) sections.push(`## Why\n\n${doc.why.trim()}`);
	if (doc.requirements.length > 0) {
		const reqLines = doc.requirements.map((req) => {
			const parts = req.text.trim().split("\n");
			const head = `- ${req.id} ${parts[0] ?? ""}`;
			const rest = parts.slice(1).map((line) => `  ${line}`);
			return [head, ...rest].join("\n");
		});
		sections.push(`## Requirements\n\n${reqLines.join("\n")}`);
	}
	if (doc.not_in_feature.trim()) {
		sections.push(`## Not in this feature\n\n${doc.not_in_feature.trim()}`);
	}
	for (const sec of doc.extra_sections) {
		const body = sec.body.trim();
		sections.push(body ? `## ${sec.heading.trim()}\n\n${body}` : `## ${sec.heading.trim()}`);
	}

	if (sections.length === 0) return `${out.join("\n")}\n`;
	return `${out.join("\n")}\n\n${sections.join("\n\n")}\n`;
}

function formatScalar(value: string): string {
	if (value === "") return '""';
	const needsQuote =
		value !== value.trim() ||
		value.includes(": ") ||
		value.endsWith(":") ||
		value.includes(" #") ||
		/["'\n\t]/.test(value) ||
		/^[#[{&*!|>]/.test(value) ||
		value === "~" ||
		value === "null" ||
		value === "Null" ||
		value === "NULL";
	if (!needsQuote) return value;
	const escaped = value
		.replaceAll("\\", "\\\\")
		.replaceAll('"', '\\"')
		.replaceAll("\n", "\\n")
		.replaceAll("\t", "\\t");
	return `"${escaped}"`;
}
