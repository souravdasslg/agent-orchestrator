// Fork addition (Specs): project Specs tab: readable features, a map of all of them, change review, new feature and export.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewRecords } from "../../hooks/useCrew";
import { apiErrorMessage } from "../../lib/api-client";
import {
	featureView,
	matchesFilter,
	NO_SELECTION,
	projectTracksTests,
	SPEC_FILTERS,
	visibleRules,
	type SpecFeatureView,
	type SpecFilter,
	type SpecSelection,
} from "../../lib/specs/spec-view";
import { invalidateSpecs, useSpecFiles, useSpecProposals, useSpecsClient, useSpecsTree } from "../../lib/specs/specs-client";
import { AlertTriangle } from "../app-icons";
import { BridgePanel } from "../fork/BridgePanel";
import { MarkdownEditor } from "../MarkdownEditor";
import { Button } from "../ui/button";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { SpecChangeReview } from "./SpecChangeReview";
import { SpecFeature } from "./SpecFeature";
import { SpecMap } from "./SpecMap";
import { SpecNewDialog, type NewSpecInput } from "./SpecNewDialog";
import { SpecHistory, SpecRelated } from "./SpecRelated";
import { SpecTree, type SpecRecordGroup } from "./SpecTree";
import "./specs.css";

type SpecsTab = "files" | "graph";

const FILTER_LABELS = { gaps: "specs.filter.gaps", noTest: "specs.rule.noTest", recheck: "specs.filter.recheck" } as const;
const FILTERS = Object.keys(SPEC_FILTERS) as SpecFilter[];

interface SpecsPageProps {
	projectId: string;
	onOpenPlan?: (planId: string) => void;
}

export function SpecsPage({ initialView = "files", ...props }: SpecsPageProps & { initialView?: SpecsTab }) {
	const [tab, setTab] = useState<SpecsTab>(initialView);
	return <ProjectSpecs key={props.projectId} {...props} tab={tab} onTab={setTab} />;
}

function ProjectSpecs({ projectId, onOpenPlan, tab, onTab }: SpecsPageProps & { tab: SpecsTab; onTab: (tab: SpecsTab) => void }) {
	const { t } = useTranslation();
	const client = useSpecsClient();
	const queryClient = useQueryClient();

	const treeQuery = useSpecsTree(projectId, true);
	const proposals = useSpecProposals(projectId, "pending").data ?? [];
	const decisions = useCrewRecords(projectId, { kind: "decision" }).data;
	const changes = useCrewRecords(projectId, { kind: "change" }).data;
	const crewFeatures = useCrewRecords(projectId, { kind: "feature" }).data;

	const [featureId, setFeatureId] = useState<string | null>(null);
	const [selection, setSelection] = useState<SpecSelection>(NO_SELECTION);
	const [mapPick, setMapPick] = useState<string | null | undefined>(undefined);
	const [filter, setFilter] = useState<SpecFilter | null>(null);
	const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
	const [scrollTo, setScrollTo] = useState<{ featureId: string; ruleId: string } | null>(null);
	const [draft, setDraft] = useState<{ path: string; hash: string; content: string } | null>(null);
	const [showHistory, setShowHistory] = useState(false);
	const [proposalId, setProposalId] = useState<string | null>(null);
	const [newOpen, setNewOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const entries = useMemo(() => treeQuery.data?.features ?? [], [treeQuery.data]);
	const files = useSpecFiles(projectId, entries);
	const views = useMemo(
		() => new Map(entries.map((entry, i) => [entry.featureId, featureView(entry, files[i]?.doc)])),
		[entries, files],
	);
	const list = useMemo(() => [...views.values()], [views]);
	const tracksTests = useMemo(() => projectTracksTests(list), [list]);
	const current = (featureId ? views.get(featureId) : undefined) ?? list[0] ?? null;
	const currentFile = current ? files[entries.indexOf(current.entry)] : undefined;
	const edit = draft && draft.path === current?.path ? draft : null;
	const reading = current ? visibleRules(current, selection, filter) : null;

	const openRow = (id: string) => setOpenRows((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));

	// A feature that opens on its own, or that was just created, needs its area open once it is known.
	const area = (featureId ? views.get(featureId) : list[0])?.area;
	useEffect(() => {
		if (area) setOpenRows((prev) => new Set(prev).add(area));
	}, [featureId, area]);

	const reveal = (view: SpecFeatureView, ruleId: string | null) => {
		openRow(view.area);
		const part = view.parts.find((p) => p.rules.some((r) => r.id === ruleId));
		if (part) openRow(part.id);
	};

	const openSpec = (id: string, ruleId?: string) => {
		const view = views.get(id);
		if (!view) return;
		const moved = id !== current?.id;
		const rule = ruleId ? view.rules.find((r) => r.id === ruleId) : undefined;
		onTab("files");
		setProposalId(null);
		setFeatureId(id);
		setShowHistory(false);
		if (moved) setDraft(null);
		if (rule && !matchesFilter(view, rule, filter)) setFilter(null);
		setSelection({ ...NO_SELECTION, ruleId: rule?.id ?? null });
		reveal(view, rule?.id ?? null);
		if (rule) setScrollTo({ featureId: id, ruleId: rule.id });
		else if (moved) setScrollTo(null);
	};

	const select = (next: SpecSelection) => {
		setSelection(next);
		if (next.focus?.kind === "part") openRow(next.focus.id);
		if (current && next.ruleId) reveal(current, next.ruleId);
	};

	const proposal = proposals.find((p) => p.id === proposalId) ?? null;

	const failed = (err: unknown) => setError(apiErrorMessage(err));
	const done = (path?: string) => {
		setError(null);
		invalidateSpecs(queryClient, projectId, path);
	};
	const decided = (path?: string) => {
		setProposalId(null);
		done(path);
	};

	const save = useMutation({
		mutationFn: (input: { path: string; hash: string; content: string }) =>
			client.updateFeature(projectId, { path: input.path, content: input.content, expectedHash: input.hash }),
		onSuccess: (_res, input) => {
			setDraft((d) => (d?.path === input.path ? null : d));
			done(input.path);
		},
		onError: failed,
	});
	const create = useMutation({
		mutationFn: (input: NewSpecInput) =>
			client.createFeature(projectId, {
				area: input.area.trim() || "general",
				title: input.title.trim(),
				status: "idea",
				why: input.why.trim(),
				requirements: input.requirement.trim() ? [{ id: "R-1", text: input.requirement.trim() }] : [],
			}),
		onSuccess: (res) => {
			setNewOpen(false);
			onTab("files");
			setFeatureId(res.featureId);
			setSelection(NO_SELECTION);
			done();
		},
		onError: failed,
	});
	const accept = useMutation({
		mutationFn: (id: string) => client.acceptProposal(projectId, id),
		onSuccess: (accepted) => decided(accepted.relPath),
		onError: failed,
	});
	const reject = useMutation({
		mutationFn: ({ id, note }: { id: string; note: string }) => client.rejectProposal(projectId, id, note),
		onSuccess: () => decided(),
		onError: failed,
	});
	const reply = useMutation({
		mutationFn: ({ id, message }: { id: string; message: string }) => client.replyProposal(projectId, id, message),
		onSuccess: () => done(),
		onError: failed,
	});
	const dismiss = useMutation({
		mutationFn: ({ id, ruleId }: { id: string; ruleId?: string }) => client.dismissRecheck(projectId, id, ruleId),
		onSuccess: () => done(),
		onError: failed,
	});
	const moveCrewFeatures = useMutation({
		mutationFn: async () => client.moveCrewFeatures?.(projectId),
		onSuccess: () => done(),
		onError: failed,
	});

	const importSpecs = useMutation({
		mutationFn: () => client.importSpecs(projectId),
		onSuccess: () => done(),
		onError: failed,
	});

	const exportMarkdown = async () => {
		try {
			const res = await client.exportMarkdown(projectId);
			const url = URL.createObjectURL(new Blob([res.markdown], { type: "text/markdown;charset=utf-8" }));
			const link = document.createElement("a");
			link.href = url;
			link.download = res.filename;
			link.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			failed(err);
		}
	};

	const recordGroups = useMemo(
		(): SpecRecordGroup[] => [
			{ id: "decisions", label: t("specs.tree.decisions"), records: decisions ?? [] },
			{ id: "changes", label: t("specs.tree.changes"), records: changes ?? [] },
		],
		[t, decisions, changes],
	);
	const empty = entries.length === 0 && !treeQuery.isLoading;
	const importable = treeQuery.data?.importableFiles ?? 0;

	return (
		<div className="sp-root" data-testid="specs-page">
			<div className="sp-bar">
				<Tabs
					value={tab}
					onValueChange={(value) => {
						onTab(value as SpecsTab);
						setProposalId(null);
					}}
				>
					<TabsList variant="segmented" aria-label={t("specs.viewSwitcherAria")}>
						<TabsTrigger value="files" data-testid="specs-view-files" onClick={() => setProposalId(null)}>
							{t("specs.view.features")}
						</TabsTrigger>
						<TabsTrigger value="graph" data-testid="specs-view-graph" onClick={() => setProposalId(null)}>
							{t("specs.view.map")}
						</TabsTrigger>
					</TabsList>
				</Tabs>
				<span className="sp-mono" data-testid="specs-summary-counts">
					{t("specs.count.features", { count: list.length })} · {t("specs.count.rules", { count: list.reduce((n, v) => n + v.rules.length, 0) })}
				</span>
				<span className="sp-bar-end">
					{tab === "files" && !proposal
						? FILTERS.filter((id) => SPEC_FILTERS[id].available(list)).map((id) => (
								<Button
									key={id}
									type="button"
									variant="secondary"
									aria-pressed={filter === id}
									data-testid={`specs-filter-${id}`}
									onClick={() => setFilter(filter === id ? null : id)}
								>
									{t(FILTER_LABELS[id])}
								</Button>
							))
						: null}
					{proposals.length > 0 ? (
						<Button type="button" variant="secondary" data-testid="specs-open-proposal" onClick={() => setProposalId(proposals[0]!.id)}>
							<AlertTriangle className="sp-warn size-icon-sm" aria-hidden="true" />
							{t("specs.proposal.pendingCount", { count: proposals.length })}
						</Button>
					) : null}
					<Button type="button" variant="secondary" data-testid="specs-export" onClick={() => void exportMarkdown()}>
						{t("specs.action.export")}
					</Button>
					<Button type="button" variant="primary" data-testid="specs-new-feature" onClick={() => setNewOpen(true)}>
						{t("specs.action.newFeature")}
					</Button>
				</span>
			</div>

			{error || treeQuery.error ? (
				<div role="alert" className="sp-error">
					{error ?? treeQuery.error?.message}
				</div>
			) : null}

			{proposal ? (
				<SpecChangeReview
					projectId={projectId}
					proposal={proposal}
					featureTitle={views.get(proposal.featureId)?.title}
					busy={accept.isPending || reject.isPending}
					onAccept={() => accept.mutate(proposal.id)}
					onReject={(note) => reject.mutate({ id: proposal.id, note })}
					onReply={(message) => reply.mutateAsync({ id: proposal.id, message })}
					onClose={() => setProposalId(null)}
				/>
			) : empty ? (
				treeQuery.error ? null : (
					<BridgePanel className="p-8" data-testid="specs-empty-state">
						<div className="flex flex-col items-start gap-3">
							<h2 className="text-subtitle font-medium text-foreground">{t("specs.empty.title")}</h2>
							<p className="text-control text-muted-foreground">
								{importable > 0 ? t("specs.empty.importable", { count: importable }) : t("specs.empty.body")}
							</p>
							<div className="flex flex-wrap items-center gap-2">
								{importable > 0 ? (
									<Button
										type="button"
										variant="primary"
										disabled={importSpecs.isPending}
										data-testid="specs-import"
										onClick={() => importSpecs.mutate()}
									>
										{t("specs.action.import")}
									</Button>
								) : null}
								<Button type="button" variant="secondary" onClick={() => setNewOpen(true)}>
									{t("specs.action.newFeature")}
								</Button>
								{importable === 0 && crewFeatures?.length && client.moveCrewFeatures ? (
									<Button
										type="button"
										variant="secondary"
										disabled={moveCrewFeatures.isPending}
										data-testid="specs-move-crew-features"
										onClick={() => moveCrewFeatures.mutate()}
									>
										{t("specs.action.moveCrewFeatures")}
									</Button>
								) : null}
							</div>
						</div>
					</BridgePanel>
				)
			) : tab === "graph" ? (
				<SpecMap
					views={views}
					pickedId={mapPick === undefined ? (current?.id ?? null) : mapPick}
					tracksTests={tracksTests}
					dismissing={dismiss.isPending}
					onPick={setMapPick}
					onOpen={openSpec}
					onDismissRecheck={(id) => dismiss.mutate({ id })}
				/>
			) : (
				<div className="sp-feature-grid">
					<SpecTree
						views={list}
						current={current}
						ruleId={selection.ruleId}
						filter={filter}
						openRows={openRows}
						onOpenRows={setOpenRows}
						onOpen={openSpec}
						recordGroups={recordGroups}
					/>
					{current && reading ? (
						<SpecFeature
							view={current}
							views={views}
							selection={selection}
							reading={reading}
							scrollTo={scrollTo}
							tracksTests={tracksTests}
							dismissing={dismiss.isPending}
							onSelect={select}
							onOpen={openSpec}
							onDismissRecheck={(ruleId) => dismiss.mutate({ id: current.id, ruleId })}
							editor={
								edit ? (
									<MarkdownEditor value={edit.content} onChange={(content) => setDraft((d) => (d ? { ...d, content } : d))} filePath={current.path} />
								) : null
							}
							actions={
								edit ? (
									<>
										<Button type="button" variant="secondary" onClick={() => setDraft(null)}>
											{t("common.cancel")}
										</Button>
										<Button
											type="button"
											variant="primary"
											disabled={save.isPending}
											data-testid="specs-save"
											onClick={() => save.mutate(edit)}
										>
											{t("specs.action.save")}
										</Button>
									</>
								) : (
									<>
										<Button
											type="button"
											variant="secondary"
											aria-pressed={showHistory}
											data-testid="specs-toggle-history"
											onClick={() => setShowHistory((v) => !v)}
										>
											{t("specs.action.history")}
										</Button>
										<Button
											type="button"
											variant="secondary"
											disabled={!currentFile}
											data-testid="specs-edit-btn"
											onClick={() => currentFile && setDraft({ path: currentFile.path, hash: currentFile.hash, content: currentFile.raw })}
										>
											{t("specs.action.edit")}
										</Button>
									</>
								)
							}
							side={
								showHistory ? (
									<SpecHistory projectId={projectId} view={current} />
								) : (
									<SpecRelated
										projectId={projectId}
										view={current}
										views={views}
										rule={current.rules.find((r) => r.id === selection.ruleId) ?? null}
										shown={reading.rules}
										onOpen={openSpec}
										onOpenPlan={onOpenPlan}
									/>
								)
							}
						/>
					) : null}
				</div>
			)}

			<SpecNewDialog open={newOpen} busy={create.isPending} onOpenChange={setNewOpen} onCreate={(input) => create.mutate(input)} />
		</div>
	);
}
