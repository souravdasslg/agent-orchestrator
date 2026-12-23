// Fork addition (Specs): the project's Specs tab: all features, one feature to read, the map, change review, and agents writing specs.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useEffectEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewRecords } from "../../hooks/useCrew";
import { apiErrorMessage } from "../../lib/api-client";
import { aoBridge } from "../../lib/bridge";
import { readSpecDepth, saveSpecDepth } from "../../lib/specs/spec-depth";
import {
	featureView,
	matchesFilter,
	NO_SELECTION,
	projectTracksTests,
	searchSpecs,
	SPEC_FILTERS,
	visibleRules,
	type SpecDepth,
	type SpecFilter,
	type SpecSelection,
} from "../../lib/specs/spec-view";
import { useSpecRun } from "../../lib/specs/use-spec-run";
import { invalidateSpecs, useSpecFiles, useSpecProposals, useSpecsClient, useSpecsTree } from "../../lib/specs/specs-client";
import { AlertTriangle, MoreHorizontal, X } from "../app-icons";
import { MarkdownEditor } from "../MarkdownEditor";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { SpecRun } from "./run/SpecRun";
import { SpecChangeReview } from "./SpecChangeReview";
import { SpecFeature } from "./SpecFeature";
import { SpecMap } from "./SpecMap";
import { SpecNav, SpecSearch, type SpecPlace } from "./SpecNav";
import { SpecNewDialog, type NewSpecInput } from "./SpecNewDialog";
import { SpecOverview, type SpecRecordGroup } from "./SpecOverview";
import { SpecsStart } from "./SpecsStart";
import { useSpecRunWords } from "./spec-run-words";
import "./specs.css";

const FILTER_LABELS = { gaps: "specs.filter.gaps", noTest: "specs.rule.noTest", recheck: "specs.filter.recheck" } as const;
const FILTERS = Object.keys(SPEC_FILTERS) as SpecFilter[];
const now = () => Date.now();

interface SpecsPageProps {
	projectId: string;
	onOpenPlan?: (planId: string) => void;
	onOpenSession?: (sessionId: string) => void;
	/** The feature, and maybe the rule, a link names. */
	linked?: { featureId: string; ruleId?: string };
}

export function SpecsPage({ initialView = "files", ...props }: SpecsPageProps & { initialView?: "files" | "graph" }) {
	return <ProjectSpecs key={props.projectId} {...props} initialPlace={initialView === "graph" ? "map" : "all"} />;
}

function ProjectSpecs({ projectId, onOpenPlan, onOpenSession, linked, initialPlace }: SpecsPageProps & { initialPlace: SpecPlace }) {
	const { t } = useTranslation();
	const client = useSpecsClient();
	const queryClient = useQueryClient();

	const run = useSpecRun(projectId);
	// A run has its own stream. Two at once could take the last connection the browser allows.
	const treeQuery = useSpecsTree(projectId, true, run.info === null);
	const proposals = useSpecProposals(projectId, "pending").data ?? [];
	const decisions = useCrewRecords(projectId, { kind: "decision" }).data;
	const changes = useCrewRecords(projectId, { kind: "change" }).data;
	const crewFeatures = useCrewRecords(projectId, { kind: "feature" }).data;

	const [place, setPlace] = useState<SpecPlace>(initialPlace);
	const [featureId, setFeatureId] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [depth, setDepth] = useState<SpecDepth>(readSpecDepth);
	const [selection, setSelection] = useState<SpecSelection>(NO_SELECTION);
	const [openRules, setOpenRules] = useState<ReadonlySet<string>>(new Set());
	const [mapPick, setMapPick] = useState<string | null | undefined>(undefined);
	const [filter, setFilter] = useState<SpecFilter | null>(null);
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
	const searched = useDeferredValue(query.trim());
	const hits = useMemo(() => (searched ? searchSpecs(list, searched) : null), [list, searched]);
	const found = useMemo(() => (hits ? new Set(hits.keys()) : null), [hits]);

	const current = place === "feature" && featureId ? (views.get(featureId) ?? null) : null;
	const currentFile = current ? files[entries.indexOf(current.entry)] : undefined;
	const edit = draft && draft.path === current?.path ? draft : null;
	const reading = current ? visibleRules(current, selection, filter) : null;
	const words = useSpecRunWords(run.info?.kind, (run.state?.features.length ?? 0) > 0);

	const changeDepth = (next: SpecDepth) => {
		setDepth(next);
		saveSpecDepth(next);
	};

	const go = (next: SpecPlace) => {
		setPlace(next);
		setProposalId(null);
		setQuery("");
		setShowHistory(false);
	};

	const openSpec = (id: string, ruleId?: string) => {
		const view = views.get(id);
		if (!view) return;
		const rule = ruleId ? view.rules.find((r) => r.id === ruleId) : undefined;
		if (id !== current?.id) {
			setDraft(null);
			setOpenRules(new Set());
			setScrollTo(null);
		}
		go("feature");
		setFeatureId(id);
		if (rule && !matchesFilter(view, rule, filter)) setFilter(null);
		setSelection({ ...NO_SELECTION, ruleId: rule?.id ?? null });
		if (!rule) return;
		if (depth === "short") changeDepth("normal");
		setOpenRules((prev) => new Set(prev).add(rule.id));
		setScrollTo({ featureId: id, ruleId: rule.id });
	};

	const linkedTo = linked && views.has(linked.featureId) ? `${linked.featureId} ${linked.ruleId ?? ""}` : null;
	const openLinked = useEffectEvent(() => linked && openSpec(linked.featureId, linked.ruleId));
	useEffect(() => {
		if (linkedTo) openLinked();
	}, [linkedTo]);

	const toggleRule = (ruleId: string) => {
		setOpenRules((prev) => {
			const next = new Set(prev);
			if (!next.delete(ruleId)) next.add(ruleId);
			return next;
		});
		setSelection((prev) => ({ ...prev, ruleId }));
	};

	// A run ends on the page with everything it wrote.
	const running = run.info !== null;
	useEffect(() => {
		if (running) setPlace("all");
	}, [running]);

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
			go("feature");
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
	const toReview =
		proposals.length > 0 ? (
			<Button type="button" variant="secondary" data-testid="specs-open-proposal" onClick={() => setProposalId(proposals[0]!.id)}>
				<AlertTriangle className="sp-warn size-icon-sm" aria-hidden="true" />
				{t("specs.proposal.pendingCount", { count: proposals.length })}
			</Button>
		) : null;
	const newDialog = <SpecNewDialog open={newOpen} busy={create.isPending} onOpenChange={setNewOpen} onCreate={(input) => create.mutate(input)} />;
	const empty = entries.length === 0 && !treeQuery.isLoading && !treeQuery.error;
	const importable = treeQuery.data?.importableFiles ?? 0;
	const problem = error ?? treeQuery.error?.message ?? (run.error ? apiErrorMessage(run.error) : null);
	const alert = problem ? (
		<div role="alert" className="sp-error">
			{problem}
		</div>
	) : null;

	if (!proposal && (run.state !== null || (empty && !run.loading))) {
		return (
			<div className="sp-root" data-testid="specs-page">
				{toReview ? <div className="sp-notice">{toReview}</div> : null}
				{alert}
				<SpecRun
					run={run.state}
					words={words}
					now={now}
					idle={
						<SpecsStart
							offer={run.offer}
							importable={importable}
							busy={run.busy || importSpecs.isPending || moveCrewFeatures.isPending}
							canMove={Boolean(crewFeatures?.length && client.moveCrewFeatures)}
							onWrite={(agents) => run.start({ kind: "write", agents })}
							onImport={() => importSpecs.mutate()}
							onMove={() => moveCrewFeatures.mutate()}
							onNew={() => setNewOpen(true)}
						/>
					}
					onStop={run.stop}
					onAgain={() => (run.state?.features.length ? run.goOn() : run.restart({ kind: run.info?.kind ?? "write" }))}
					onAnswer={onOpenSession}
					choice={{ onKeep: run.keep, onDiscard: run.discard, busy: run.busy }}
				/>
				{newDialog}
			</div>
		);
	}

	const canRun = Boolean(run.offer && !run.offer.problem && !run.busy);
	const hard = list.filter((v) => !v.hasOutline && v.rules.length > 2).length;
	const search = <SpecSearch query={query} onQuery={setQuery} />;
	const filters = FILTERS.filter((id) => SPEC_FILTERS[id].available(list)).map((id) => (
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
	));
	const moreButton = (testId: string) => (
		<DropdownMenuTrigger asChild>
			<Button type="button" variant="secondary" size="icon" aria-label={t("specs.action.more")} data-testid={testId}>
				<MoreHorizontal className="size-icon-md" aria-hidden="true" />
			</Button>
		</DropdownMenuTrigger>
	);

	return (
		<div className="sp-root" data-testid="specs-page">
			{alert}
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
			) : (
				<div className="sp-body">
					<SpecNav
						views={list}
						shown={found}
						place={place}
						currentId={current?.id ?? null}
						query={query}
						onQuery={setQuery}
						onPlace={go}
						onOpen={openSpec}
					/>
					{place === "map" && !hits ? (
						<SpecMap
							views={views}
							pickedId={mapPick === undefined ? (featureId ?? list[0]?.id ?? null) : mapPick}
							tracksTests={tracksTests}
							dismissing={dismiss.isPending}
							onPick={setMapPick}
							onOpen={openSpec}
							onDismissRecheck={(id) => dismiss.mutate({ id })}
						/>
					) : current && reading && !hits ? (
						<SpecFeature
							projectId={projectId}
							view={current}
							views={views}
							depth={depth}
							selection={selection}
							reading={reading}
							openRules={openRules}
							scrollTo={scrollTo}
							tracksTests={tracksTests}
							dismissing={dismiss.isPending}
							historyOpen={showHistory}
							onDepth={changeDepth}
							onSelect={setSelection}
							onToggleRule={toggleRule}
							onOpen={openSpec}
							onOpenPlan={onOpenPlan}
							onSimplify={canRun ? () => run.start({ kind: "readable", featureIds: [current.id] }) : undefined}
							onStillRight={(ruleId) => dismiss.mutate({ id: current.id, ruleId })}
							filterNote={
								filter ? (
									<Button type="button" variant="secondary" size="sm" data-testid="specs-filter-off" onClick={() => setFilter(null)}>
										{t(FILTER_LABELS[filter])}
										<X className="size-icon-xs" aria-hidden="true" />
									</Button>
								) : null
							}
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
										<Button type="button" variant="primary" disabled={save.isPending} data-testid="specs-save" onClick={() => save.mutate(edit)}>
											{t("specs.action.save")}
										</Button>
									</>
								) : showHistory ? (
									<Button type="button" variant="secondary" data-testid="specs-history-close" onClick={() => setShowHistory(false)}>
										{t("specs.proposal.back")}
									</Button>
								) : (
									<>
										{toReview}
										<DropdownMenu>
											{moreButton("specs-feature-menu")}
											<DropdownMenuContent align="end">
												<DropdownMenuItem
													disabled={!currentFile}
													data-testid="specs-edit-btn"
													onSelect={() => currentFile && setDraft({ path: currentFile.path, hash: currentFile.hash, content: currentFile.raw })}
												>
													{t("specs.action.edit")}
												</DropdownMenuItem>
												<DropdownMenuItem data-testid="specs-toggle-history" onSelect={() => setShowHistory(true)}>
													{t("specs.action.history")}
												</DropdownMenuItem>
												<DropdownMenuItem onSelect={() => void aoBridge.clipboard.writeText(current.id)}>
													{t("specs.rule.copy", { reference: current.id })}
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</>
								)
							}
						/>
					) : (
						<SpecOverview
							views={list}
							hits={hits}
							filter={filter}
							search={search}
							recordGroups={recordGroups}
							onOpen={openSpec}
							tools={
								<>
									{filters}
									<span className="sp-spring" />
									{toReview}
									<Button type="button" variant="primary" data-testid="specs-new-feature" onClick={() => setNewOpen(true)}>
										{t("specs.action.newFeature")}
									</Button>
									<DropdownMenu>
										{moreButton("specs-menu")}
										<DropdownMenuContent align="end">
											<DropdownMenuItem disabled={!canRun} data-testid="specs-write-missing" onSelect={() => run.start({ kind: "write" })}>
												{t("specs.action.writeMissing")}
											</DropdownMenuItem>
											{hard > 0 ? (
												<DropdownMenuItem disabled={!canRun} data-testid="specs-simplify-all" onSelect={() => run.start({ kind: "readable" })}>
													{t("specs.simplify.all", { count: hard })}
												</DropdownMenuItem>
											) : null}
											<DropdownMenuItem data-testid="specs-export" onSelect={() => void exportMarkdown()}>
												{t("specs.action.export")}
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								</>
							}
						/>
					)}
				</div>
			)}
			{newDialog}
		</div>
	);
}
