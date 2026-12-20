// Fork addition (Specs): sample Specs engine with the approved ao-demo feature set for preview and e2e.
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { formatSpecMarkdown, parseSpecMarkdown, slugifySpecName } from "./spec-parse";
import type {
	CreateSpecRequest,
	SpecDiffResult,
	SpecExportResponse,
	SpecFileDetail,
	SpecProposal,
	SpecTree,
	SpecTreeEntry,
	SpecVersionContent,
	SpecVersionEntry,
	SpecWriteResult,
	UpdateSpecRequest,
} from "./specs-types";

interface FakeStoredSpec {
	path: string;
	raw: string;
	hash: string;
	dirty: boolean;
	history: Array<{ sha: string; shortSha: string; subject: string; author: string; timestamp: string; raw: string }>;
}

function fakeHash(text: string): string {
	let h = 2166136261;
	for (let i = 0; i < text.length; i += 1) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return (h >>> 0).toString(16).padStart(8, "0");
}

function seedSpec(
	id: string,
	title: string,
	status: "idea" | "planned" | "building" | "shipped" | "changed" | "retired",
	area: string,
	slug: string,
	opts: {
		owner?: string;
		part_of?: string;
		needs?: string[];
		replaces?: string[];
		why: string;
		requirements?: Array<{ id: string; text: string }>;
		not_in_feature?: string;
		sha: string;
		subject: string;
		author?: string;
		timestamp?: string;
	},
): FakeStoredSpec {
	const raw = formatSpecMarkdown({
		id,
		title,
		status,
		owner: opts.owner ?? "pm",
		part_of: opts.part_of,
		needs: opts.needs ?? [],
		replaces: opts.replaces ?? [],
		why: opts.why,
		requirements: opts.requirements ?? [],
		not_in_feature: opts.not_in_feature ?? "",
		extra_sections: [],
	});
	return {
		path: `specs/features/${area}/${slug}.md`,
		raw,
		hash: fakeHash(raw),
		dirty: false,
		history: [
			{
				sha: `${opts.sha}000000000000000000000000000000000`,
				shortSha: opts.sha,
				subject: opts.subject,
				author: opts.author ?? "you",
				timestamp: opts.timestamp ?? "2026-12-18T14:30:00Z",
				raw,
			},
		],
	};
}

export class SpecsFake {
	private files = new Map<string, FakeStoredSpec>();
	private proposals = new Map<string, SpecProposal>();
	private rechecks = new Map<string, string>();
	private reqStates = new Map<string, { state: "unchecked" | "checked" | "recheck"; stepId?: string; checkId?: string; commit?: string }>();
	private highestFeature = 16;
	private listeners = new Set<() => void>();

	constructor() {
		this.reset();
	}

	reset(): void {
		this.files.clear();
		this.proposals.clear();
		this.rechecks.clear();
		this.reqStates.clear();
		this.highestFeature = 16;

		const initial: FakeStoredSpec[] = [
			seedSpec("F-3", "Reports", "shipped", "reports", "reports", {
				why: "Core interactive reports tables across projects.",
				requirements: [
					{ id: "R-1", text: "Render report tables with sortable columns" },
					{ id: "R-4", text: "Every report's toolbar has an Export button" },
				],
				sha: "4c1e9a2",
				subject: "spec: F-3 v6, core reports table",
			}),
			seedSpec("F-12", "CSV export", "building", "reports", "csv-export", {
				part_of: "F-3",
				needs: ["F-14"],
				why: "People copy report tables into spreadsheets by hand, and big reports break the copy. One Export button gives them a file they can open anywhere.",
				requirements: [
					{ id: "R-1", text: "Any report exports as CSV with the columns in docs/csv-columns.md" },
					{ id: "R-2", text: "A 50k-row report exports in under 2 seconds" },
					{ id: "R-3", text: "An empty report exports the header row only" },
				],
				not_in_feature: "Excel files (see D-4). Scheduled exports belong to F-13.",
				sha: "4c1e9a2",
				subject: "spec: F-12 v4, add R-3 empty report",
			}),
			seedSpec("F-14", "Stream big reports", "building", "reports", "stream-big-reports", {
				part_of: "F-3",
				why: "Reports over 10k rows must stream in chunks without buffering the entire dataset.",
				requirements: [{ id: "R-1", text: "Chunked streaming keeps memory below 200 MB" }],
				sha: "77b2c13",
				subject: "spec: F-14 v1, split streaming from CSV export",
			}),
			seedSpec("F-13", "Report emails", "planned", "reports", "report-emails", {
				part_of: "F-3",
				needs: ["F-12"],
				why: "Weekly scheduled report deliveries by email.",
				sha: "a51d0e7",
				subject: "spec: F-13 v1, scheduled report emails",
			}),
			seedSpec("F-7", "Sign in", "shipped", "accounts", "sign-in", {
				why: "Sign in to access project workspaces.",
				requirements: [{ id: "R-1", text: "Users authenticate with passkeys or email" }],
				sha: "9e1a0b3",
				subject: "spec: F-7 v3, add passkey sign in",
			}),
			seedSpec("F-9", "Sessions, not cookies", "planned", "accounts", "sessions-not-cookies", {
				needs: ["F-7"],
				replaces: ["F-8"],
				why: "Short-lived session tokens avoid cookie rotation issues.",
				sha: "3b7c8d1",
				subject: "spec: F-9 v2, session token expiry",
			}),
			seedSpec("F-8", "Cookie auth", "retired", "accounts", "cookie-auth", {
				why: "Legacy cookie authentication replaced by F-9.",
				sha: "10ab4c2",
				subject: "spec: F-8 v3, retire cookie auth",
			}),
			seedSpec("F-15", "Dark mode", "building", "look", "dark-mode", {
				needs: ["F-16"],
				why: "Dark Bridge appearance across all screens.",
				sha: "6f2e1d9",
				subject: "spec: F-15 v2, dark mode tokens",
			}),
			seedSpec("F-16", "Theme tokens", "shipped", "look", "theme-tokens", {
				why: "Shared semantic color and typography tokens.",
				sha: "2d9c5e0",
				subject: "spec: F-16 v1, semantic tokens",
			}),
		];

		for (const item of initial) {
			this.files.set(item.path, item);
		}
		this.rechecks.set("F-9", "F-7 changed");
		this.reqStates.set("F-12 R-1", { state: "checked", stepId: "step-2", checkId: "chk-2", commit: "3f2a91c" });
		this.reqStates.set("F-7 R-1", { state: "checked", stepId: "step-1", checkId: "chk-1", commit: "9e1a0b3" });

		const f12 = this.files.get("specs/features/reports/csv-export.md")!;
		const proposedRaw = f12.raw.replace(
			"- R-2 A 50k-row report exports in under 2 seconds",
			"- R-2 A 50k-row report exports in under 3 seconds on CI\n  Goal: under 2 seconds on a developer machine",
		);
		this.proposals.set("sprop-f12-r2", {
			id: "sprop-f12-r2",
			projectId: "ao-demo",
			featureId: "F-12",
			relPath: f12.path,
			kind: "edit",
			baseHash: f12.hash,
			newText: proposedRaw,
			summary: "Relax R-2 for CI",
			reason: "The 2 s target fails on the CI machine only; locally it's 1.4 s. Proposing 3 s for CI and keeping 2 s as the goal.",
			proposedBy: "captain",
			planId: "crew.csv-export-failed",
			state: "pending",
			stale: false,
			currentHash: f12.hash,
			patch: `--- a/${f12.path}\n+++ b/${f12.path}\n@@ -14,3 +14,4 @@\n - R-1 Any report exports as CSV with the columns in docs/csv-columns.md\n-- R-2 A 50k-row report exports in under 2 seconds\n+- R-2 A 50k-row report exports in under 3 seconds on CI\n+  Goal: under 2 seconds on a developer machine\n - R-3 An empty report exports the header row only\n`,
			createdAt: "2026-12-18T14:59:00Z",
			updatedAt: "2026-12-18T14:59:00Z",
		});

		this.notify();
	}

	subscribe(_projectId: string, fn: () => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private notify(): void {
		for (const fn of this.listeners) fn();
	}

	async getTree(projectId: string): Promise<SpecTree> {
		const features: SpecTreeEntry[] = [];
		let dirtyCount = 0;
		for (const stored of this.files.values()) {
			const parsed = parseSpecMarkdown(stored.raw);
			if (!parsed.ok) continue;
			const parts = stored.path.split("/");
			const area = parts[2] ?? "general";
			const slug = (parts[3] ?? "").replace(/\.md$/, "");
			if (stored.dirty) dirtyCount += 1;
			const reqStates = parsed.doc.requirements
				.map((r) => {
					const st = this.reqStates.get(`${parsed.doc.id} ${r.id}`);
					if (!st) return null;
					return {
						featureId: parsed.doc.id,
						requirementId: r.id,
						state: st.state,
						proofStepId: st.stepId,
						proofCheckId: st.checkId,
						proofCommit: st.commit,
						updatedAt: "2026-12-18T14:30:00Z",
					};
				})
				.filter((x): x is NonNullable<typeof x> => Boolean(x));

			features.push({
				featureId: parsed.doc.id,
				path: stored.path,
				area,
				slug,
				title: parsed.doc.title,
				status: parsed.doc.status,
				owner: parsed.doc.owner,
				partOf: parsed.doc.part_of,
				needs: parsed.doc.needs,
				replaces: parsed.doc.replaces,
				requirements: parsed.doc.requirements,
				requirementStates: reqStates,
				recheckReason: this.rechecks.get(parsed.doc.id),
				linkedPlans:
					parsed.doc.id === "F-12"
						? [{ planId: "crew.csv-export-running", title: "Add CSV export", relation: "adds", state: "running", done: 2, total: 6 }]
						: undefined,
				fileHash: stored.hash,
				lastCommit: stored.history[0]?.shortSha,
				lastCommitAt: stored.history[0]?.timestamp,
				dirty: stored.dirty,
			});
		}
		features.sort((a, b) => a.path.localeCompare(b.path));
		return {
			projectId,
			branch: "main",
			headShortSha: "4c1e9a2",
			dirtyCount,
			highestFeatureId: this.highestFeature,
			features,
		};
	}

	async getFile(_projectId: string, relPath: string): Promise<SpecFileDetail> {
		const stored = this.files.get(relPath);
		if (!stored) throw new AoError("SPEC_NOT_FOUND", `Unknown spec file ${relPath}`);
		const parsed = parseSpecMarkdown(stored.raw);
		return {
			path: stored.path,
			hash: stored.hash,
			dirty: stored.dirty,
			raw: stored.raw,
			doc: parsed.ok ? parsed.doc : undefined,
			parseError: parsed.ok ? undefined : parsed.error,
		};
	}

	async getHistory(_projectId: string, relPath: string): Promise<SpecVersionEntry[]> {
		const stored = this.files.get(relPath);
		if (!stored) return [];
		const total = stored.history.length;
		return stored.history.map((h, i) => ({
			version: total - i,
			sha: h.sha,
			shortSha: h.shortSha,
			subject: h.subject,
			author: h.author,
			timestamp: h.timestamp,
		}));
	}

	async getVersion(_projectId: string, relPath: string, sha: string): Promise<SpecVersionContent> {
		const stored = this.files.get(relPath);
		const ver = stored?.history.find((h) => h.sha === sha || h.shortSha === sha);
		const raw = ver?.raw ?? stored?.raw ?? "";
		const parsed = parseSpecMarkdown(raw);
		return { path: relPath, sha, raw, doc: parsed.ok ? parsed.doc : undefined };
	}

	async getDiff(_projectId: string, relPath: string, from: string, to: string): Promise<SpecDiffResult> {
		return { path: relPath, from, to, patch: "" };
	}

	async createFeature(_projectId: string, input: CreateSpecRequest): Promise<SpecWriteResult> {
		this.highestFeature += 1;
		const id = input.featureId && input.featureId !== "new" ? input.featureId : `F-${this.highestFeature}`;
		const area = slugifySpecName(input.area || "general");
		const slug = slugifySpecName(input.slug || input.title);
		const relPath = `specs/features/${area}/${slug}.md`;
		const raw =
			input.raw ||
			formatSpecMarkdown({
				id,
				title: input.title,
				status: (input.status ?? "idea") as "idea" | "planned" | "building" | "shipped" | "changed" | "retired",
				owner: input.owner ?? "pm",
				part_of: input.partOf,
				needs: input.needs ?? [],
				replaces: input.replaces ?? [],
				why: input.why ?? "",
				requirements: input.requirements ?? [],
				not_in_feature: input.notInFeature ?? "",
				extra_sections: [],
			});
		const parsed = parseSpecMarkdown(raw);
		if (!parsed.ok) throw new AoError("SPEC_INVALID", parsed.error.message);
		const hash = fakeHash(raw);
		const sha = hash.slice(0, 7);
		this.files.set(relPath, {
			path: relPath,
			raw,
			hash,
			dirty: false,
			history: [{ sha, shortSha: sha, subject: `spec: ${id} v1, ${input.title}`, author: "you", timestamp: new Date().toISOString(), raw }],
		});
		this.notify();
		return { path: relPath, featureId: id, hash, commitSha: sha, doc: parsed.doc };
	}

	async updateFeature(_projectId: string, input: UpdateSpecRequest): Promise<SpecWriteResult> {
		const stored = this.files.get(input.path);
		if (!stored) throw new AoError("SPEC_NOT_FOUND", `Unknown spec ${input.path}`);
		const prevParsed = parseSpecMarkdown(stored.raw);
		const parsed = parseSpecMarkdown(input.content);
		if (!parsed.ok) throw new AoError("SPEC_INVALID", parsed.error.message);
		const hash = fakeHash(input.content);
		const sha = hash.slice(0, 7);
		stored.raw = input.content;
		stored.hash = hash;
		stored.history.unshift({
			sha,
			shortSha: sha,
			subject: `spec: ${parsed.doc.id} v${stored.history.length + 1}, ${input.summary || "update"}`,
			author: "you",
			timestamp: new Date().toISOString(),
			raw: input.content,
		});
		// Mark dependent features recheck if requirements changed.
		if (prevParsed.ok && JSON.stringify(prevParsed.doc.requirements) !== JSON.stringify(parsed.doc.requirements)) {
			for (const other of this.files.values()) {
				const op = parseSpecMarkdown(other.raw);
				if (op.ok && op.doc.needs.includes(parsed.doc.id)) {
					this.rechecks.set(op.doc.id, `${parsed.doc.id} changed`);
				}
			}
		}
		this.notify();
		return { path: stored.path, featureId: parsed.doc.id, hash, commitSha: sha, doc: parsed.doc };
	}

	async listProposals(_projectId: string, state?: string): Promise<SpecProposal[]> {
		const out: SpecProposal[] = [];
		for (const prop of this.proposals.values()) {
			if (state && prop.state !== state) continue;
			const cur = this.files.get(prop.relPath);
			const stale = Boolean(prop.kind === "edit" && prop.baseHash && cur && cur.hash !== prop.baseHash);
			out.push({ ...prop, stale, currentHash: cur?.hash });
		}
		return out;
	}

	async acceptProposal(projectId: string, proposalId: string): Promise<SpecProposal> {
		const prop = this.proposals.get(proposalId);
		if (!prop) throw new AoError("SPEC_PROPOSAL_NOT_FOUND", `Unknown proposal ${proposalId}`);
		const cur = this.files.get(prop.relPath);
		if (prop.kind === "edit" && prop.baseHash && cur && cur.hash !== prop.baseHash) {
			throw new AoError("SPEC_PROPOSAL_STALE", "SPEC_PROPOSAL_STALE: spec changed since proposal");
		}
		const written = await this.updateFeature(projectId, {
			path: prop.relPath,
			content: prop.newText,
			expectedHash: cur?.hash ?? "",
			summary: prop.summary,
		});
		prop.state = "accepted";
		prop.commitSha = written.commitSha;
		prop.decidedAt = new Date().toISOString();
		this.notify();
		return { ...prop };
	}

	async rejectProposal(_projectId: string, proposalId: string, note?: string): Promise<SpecProposal> {
		const prop = this.proposals.get(proposalId);
		if (!prop) throw new AoError("SPEC_PROPOSAL_NOT_FOUND", `Unknown proposal ${proposalId}`);
		prop.state = "rejected";
		prop.decisionNote = note;
		prop.decidedAt = new Date().toISOString();
		this.notify();
		return { ...prop };
	}

	async replyProposal(_projectId: string, proposalId: string): Promise<SpecProposal> {
		const prop = this.proposals.get(proposalId);
		if (!prop) throw new AoError("SPEC_PROPOSAL_NOT_FOUND", `Unknown proposal ${proposalId}`);
		return { ...prop };
	}

	async dismissRecheck(_projectId: string, featureId: string, requirementId?: string): Promise<void> {
		if (requirementId) {
			const st = this.reqStates.get(`${featureId} ${requirementId}`);
			if (st && st.state === "recheck") st.state = "checked";
		} else {
			this.rechecks.delete(featureId);
		}
		this.notify();
	}

	async exportMarkdown(projectId: string): Promise<SpecExportResponse> {
		const tree = await this.getTree(projectId);
		const lines = [`# Project Specs (${projectId})`, ""];
		for (const f of tree.features) {
			lines.push(`## ${f.featureId}: ${f.title} (${f.status})`, "");
			for (const r of f.requirements) {
				lines.push(`- ${r.id} ${r.text}`);
			}
			lines.push("");
		}
		return { projectId, filename: `${projectId}-specs.md`, markdown: lines.join("\n") };
	}
}

let sharedSpecsFake: SpecsFake | null = null;
export function getSharedSpecsFake(): SpecsFake {
	if (!sharedSpecsFake) sharedSpecsFake = new SpecsFake();
	return sharedSpecsFake;
}
