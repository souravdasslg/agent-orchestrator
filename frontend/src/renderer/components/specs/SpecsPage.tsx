// Fork addition (Specs): project Specs tab with Files view, dagre Graph view, Change review, New feature, and Export.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	AlertTriangle,
	Check,
	CheckCheck,
	ChevronDown,
	ChevronRight,
	Download,
	FileText,
	FolderTree,
	GitCommitHorizontal,
	History,
	ListChecks,
	Network,
	Pencil,
	Plus,
	Search,
} from "../app-icons";
import { useCrewRecords } from "../../hooks/useCrew";
import {
	SPECS_QUERY_ROOT,
	useSpecFile,
	useSpecHistory,
	useSpecProposals,
	useSpecsClient,
	useSpecsTree,
} from "../../lib/specs/specs-client";
import { hasFeatureRecheck } from "../../lib/specs/spec-recheck";
import type { SpecStatus, SpecTreeEntry } from "../../lib/specs/specs-types";
import { BridgePanel } from "../fork/BridgePanel";
import { MarkdownEditor } from "../MarkdownEditor";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { SpecChangeReview } from "./SpecChangeReview";
import { SpecGraphView } from "./SpecGraphView";
import "./specs.css";

export function SpecsPage({
	projectId,
	initialView = "files",
	onOpenPlan,
	extraEmptyAction,
}: {
	projectId: string;
	initialView?: "files" | "graph";
	onOpenPlan?: (planId: string) => void;
	extraEmptyAction?: React.ReactNode;
}) {
	const { t } = useTranslation();
	const client = useSpecsClient();
	const queryClient = useQueryClient();

	const treeQuery = useSpecsTree(projectId, true);
	const proposalsQuery = useSpecProposals(projectId, "pending");
	const decisionsQuery = useCrewRecords(projectId, { kind: "decision" });
	const changesQuery = useCrewRecords(projectId, { kind: "change" });
	const crewFeaturesQuery = useCrewRecords(projectId, { kind: "feature" });

	const moveCrewFeaturesMutation = useMutation({
		mutationFn: async () => {
			if (!client.moveCrewFeatures) return null;
			return client.moveCrewFeatures(projectId);
		},
		onSuccess: () => {
			setActionError(null);
			invalidate();
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const [view, setView] = useState<"files" | "graph">(initialView);
	const [filterText, setFilterText] = useState("");
	const [selectedPath, setSelectedPath] = useState<string | null>(null);
	const [selectedGraphId, setSelectedGraphId] = useState<string | null>(null);
	const [editing, setEditing] = useState(false);
	const [draftContent, setDraftContent] = useState("");
	const [showHistory, setShowHistory] = useState(false);
	const [activeProposalId, setActiveProposalId] = useState<string | null>(null);
	const [newDialogOpen, setNewDialogOpen] = useState(false);
	const [newTitle, setNewTitle] = useState("");
	const [newArea, setNewArea] = useState("general");
	const [newWhy, setNewWhy] = useState("");
	const [newReq, setNewReq] = useState("");
	const [decisionsOpen, setDecisionsOpen] = useState(false);
	const [changesOpen, setChangesOpen] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const projectIdRef = useRef(projectId);
	projectIdRef.current = projectId;

	useEffect(() => {
		setSelectedPath(null);
		setSelectedGraphId(null);
		setEditing(false);
		setDraftContent("");
		setShowHistory(false);
		setActiveProposalId(null);
		setActionError(null);
	}, [projectId]);

	const features = treeQuery.data?.features ?? [];
	const pendingProposals = proposalsQuery.data ?? [];

	const filteredFeatures = useMemo(() => {
		const q = filterText.trim().toLowerCase();
		if (!q) return features;
		return features.filter(
			(f) =>
				f.featureId.toLowerCase().includes(q) ||
				f.title.toLowerCase().includes(q) ||
				f.area.toLowerCase().includes(q),
		);
	}, [features, filterText]);

	const groupedByArea = useMemo(() => {
		const map = new Map<string, SpecTreeEntry[]>();
		for (const f of filteredFeatures) {
			const list = map.get(f.area) ?? [];
			list.push(f);
			map.set(f.area, list);
		}
		return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
	}, [filteredFeatures]);

	const activeFeature = useMemo(() => {
		if (selectedPath) {
			const found = features.find((f) => f.path === selectedPath);
			if (found) return found;
		}
		return features[0] ?? null;
	}, [features, selectedPath]);

	const fileQuery = useSpecFile(projectId, activeFeature?.path ?? null);
	const activeProposal = useMemo(
		() => (activeProposalId ? pendingProposals.find((p) => p.id === activeProposalId) ?? null : null),
		[activeProposalId, pendingProposals],
	);
	const historyPath = activeProposal?.relPath ?? activeFeature?.path ?? null;
	const historyQuery = useSpecHistory(projectId, historyPath, showHistory || Boolean(activeProposal));

	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: [...SPECS_QUERY_ROOT, projectId] });
	};

	const saveMutation = useMutation({
		mutationFn: async () => {
			if (!activeFeature || !fileQuery.data) return projectId;
			const targetProjectId = projectId;
			await client.updateFeature(targetProjectId, {
				path: activeFeature.path,
				content: draftContent,
				expectedHash: fileQuery.data.hash,
				summary: `edit ${activeFeature.featureId}`,
			});
			return targetProjectId;
		},
		onSuccess: (targetProjectId) => {
			if (projectIdRef.current === targetProjectId) {
				setEditing(false);
				setActionError(null);
			}
			void queryClient.invalidateQueries({ queryKey: [...SPECS_QUERY_ROOT, targetProjectId] });
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const createMutation = useMutation({
		mutationFn: async () => {
			const res = await client.createFeature(projectId, {
				area: newArea.trim() || "general",
				title: newTitle.trim(),
				status: "idea" as SpecStatus,
				why: newWhy.trim(),
				requirements: newReq.trim() ? [{ id: "R-1", text: newReq.trim() }] : [],
			});
			return res;
		},
		onSuccess: (res) => {
			setNewDialogOpen(false);
			setNewTitle("");
			setNewWhy("");
			setNewReq("");
			setSelectedPath(res.path);
			setActionError(null);
			invalidate();
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const acceptProposalMutation = useMutation({
		mutationFn: (proposalId: string) => client.acceptProposal(projectId, proposalId),
		onSuccess: () => {
			setActiveProposalId(null);
			setActionError(null);
			invalidate();
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const rejectProposalMutation = useMutation({
		mutationFn: ({ proposalId, note }: { proposalId: string; note: string }) =>
			client.rejectProposal(projectId, proposalId, note),
		onSuccess: () => {
			setActiveProposalId(null);
			setActionError(null);
			invalidate();
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const replyProposalMutation = useMutation({
		mutationFn: ({ proposalId, message }: { proposalId: string; message: string }) =>
			client.replyProposal(projectId, proposalId, message),
		onSuccess: () => {
			setActionError(null);
			invalidate();
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const dismissRecheckMutation = useMutation({
		mutationFn: ({ featureId, requirementId }: { featureId: string; requirementId?: string }) =>
			client.dismissRecheck(projectId, featureId, requirementId),
		onSuccess: () => {
			setActionError(null);
			invalidate();
		},
		onError: (err) => setActionError(err instanceof Error ? err.message : String(err)),
	});

	const handleExport = async () => {
		try {
			const res = await client.exportMarkdown(projectId);
			const blob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = res.filename;
			link.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			setActionError(err instanceof Error ? err.message : String(err));
		}
	};

	const buildingCount = features.filter((f) => f.status === "building").length;
	const recheckCount = features.filter(hasFeatureRecheck).length;

	return (
		<div className="sp-root" data-testid="specs-page">
			{/* Top toolbar */}
			<div className="sp-bar">
				<div className="sp-seg" role="tablist" aria-label={t("specs.viewSwitcherAria")}>
					<button
						type="button"
						role="tab"
						aria-selected={view === "files"}
						className="sp-seg-btn"
						data-active={view === "files" ? "true" : "false"}
						data-testid="specs-view-files"
						onClick={() => {
							setView("files");
							setActiveProposalId(null);
						}}
					>
						<FolderTree className="size-icon-sm" aria-hidden="true" />
						<span>{t("specs.view.files")}</span>
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={view === "graph"}
						className="sp-seg-btn"
						data-active={view === "graph" ? "true" : "false"}
						data-testid="specs-view-graph"
						onClick={() => {
							setView("graph");
							setActiveProposalId(null);
						}}
					>
						<Network className="size-icon-sm" aria-hidden="true" />
						<span>{t("specs.view.graph")}</span>
					</button>
				</div>

				<span className="font-mono text-caption text-muted-foreground" data-testid="specs-summary-counts">
					{t("specs.summary", {
						features: features.length,
						building: buildingCount,
						recheck: recheckCount,
					})}
				</span>

				<span className="flex-1" />

				{pendingProposals.length > 0 ? (
					<Button
						type="button"
						variant="secondary"
						size="sm"
						data-testid="specs-open-proposal"
						onClick={() => {
							setView("files");
							setActiveProposalId(pendingProposals[0]!.id);
						}}
					>
						<AlertTriangle className="size-icon-sm text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
						<span>{t("specs.proposal.pendingCount", { count: pendingProposals.length })}</span>
					</Button>
				) : null}

				<Button type="button" variant="secondary" size="sm" data-testid="specs-export" onClick={() => void handleExport()}>
					<Download className="size-icon-sm" aria-hidden="true" />
					<span>{t("specs.action.export")}</span>
				</Button>

				<Button
					type="button"
					variant="primary"
					size="sm"
					data-testid="specs-new-feature"
					onClick={() => setNewDialogOpen(true)}
				>
					<Plus className="size-icon-sm" aria-hidden="true" />
					<span>{t("specs.action.newFeature")}</span>
				</Button>
			</div>

			{actionError ? (
				<div role="alert" className="rounded-sm border border-[var(--bhq-hot,#ef6461)] px-3 py-2 text-xs text-foreground">
					{actionError}
				</div>
			) : null}

			{activeProposal ? (
				<div className="flex min-h-0 flex-1">
					<SpecChangeReview
						proposal={activeProposal}
						history={historyQuery.data ?? []}
						busy={acceptProposalMutation.isPending || rejectProposalMutation.isPending}
						onAccept={() => acceptProposalMutation.mutate(activeProposal.id)}
						onReject={(note) => rejectProposalMutation.mutate({ proposalId: activeProposal.id, note })}
						onReply={(message) => replyProposalMutation.mutateAsync({ proposalId: activeProposal.id, message })}
						onClose={() => setActiveProposalId(null)}
					/>
				</div>
			) : features.length === 0 && !treeQuery.isLoading ? (
				<BridgePanel tone="default" className="p-8" data-testid="specs-empty-state">
					<div className="flex flex-col items-start gap-3">
						<h2 className="text-subtitle font-medium text-foreground">{t("specs.empty.title")}</h2>
						<p className="text-xs text-muted-foreground">{t("specs.empty.body")}</p>
						<div className="flex items-center gap-2">
							<Button type="button" variant="primary" size="sm" onClick={() => setNewDialogOpen(true)}>
								<Plus className="size-icon-sm" aria-hidden="true" />
								<span>{t("specs.action.newFeature")}</span>
							</Button>
							{(crewFeaturesQuery.data?.length ?? 0) > 0 && client.moveCrewFeatures ? (
								<Button
									type="button"
									variant="secondary"
									size="sm"
									disabled={moveCrewFeaturesMutation.isPending}
									data-testid="specs-move-crew-features"
									onClick={() => moveCrewFeaturesMutation.mutate()}
								>
									<span>{t("specs.action.moveCrewFeatures")}</span>
								</Button>
							) : null}
							{extraEmptyAction}
						</div>
					</div>
				</BridgePanel>
			) : view === "graph" ? (
				<SpecGraphView
					features={features}
					selectedFeatureId={selectedGraphId ?? activeFeature?.featureId ?? null}
					onSelectFeature={setSelectedGraphId}
					onOpenFeature={(feat) => {
						setSelectedPath(feat.path);
						setView("files");
					}}
					onDismissRecheck={(featureId) => dismissRecheckMutation.mutate({ featureId })}
				/>
			) : (
				<div className="sp-grid">
					{/* Left file tree */}
					<BridgePanel tone="default" className="flex min-h-0 flex-col overflow-hidden" data-testid="specs-tree">
						<div className="flex items-center gap-2 border-b border-border px-3 py-2">
							<Search className="size-icon-xs text-muted-foreground" aria-hidden="true" />
							<Input
								value={filterText}
								onChange={(e) => setFilterText(e.target.value)}
								placeholder={t("specs.tree.searchPlaceholder")}
								className="h-7 border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0"
							/>
						</div>
						<div className="flex-1 overflow-y-auto p-2">
							<div className="px-2 py-1 font-mono text-caption text-muted-foreground">{t("specs.tree.features")}</div>
							{groupedByArea.map(([area, items]) => (
								<div key={area} className="mb-1">
									<div className="flex items-center gap-1.5 px-3 py-1 font-mono text-caption text-muted-foreground">
										<ChevronDown className="size-icon-xs" aria-hidden="true" />
										<span>{area}</span>
									</div>
									{items.map((feat) => {
										const isSelected = activeFeature?.path === feat.path;
										const featNeedsRecheck = hasFeatureRecheck(feat);
										return (
											<button
												key={feat.featureId}
												type="button"
												className="sp-tree-row pl-6"
												data-selected={isSelected ? "true" : "false"}
												data-testid={`specs-tree-item-${feat.featureId}`}
												onClick={() => {
													setSelectedPath(feat.path);
													setActiveProposalId(null);
													setEditing(false);
												}}
											>
												<span className="sp-dot" data-status={featNeedsRecheck ? "recheck" : feat.status} />
												<span className="font-mono text-caption font-semibold text-[var(--bhq-accent,#5f9dff)] shrink-0">
													{feat.featureId}
												</span>
												<span className="flex-1 truncate text-xs text-foreground">{feat.title}</span>
												{feat.dirty ? (
													<span className="font-mono text-caption font-semibold text-[var(--bhq-warn,#f0a640)]">M</span>
												) : null}
												{featNeedsRecheck ? (
													<AlertTriangle className="size-icon-xs text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
												) : null}
											</button>
										);
									})}
								</div>
							))}

							{/* Virtual decisions & changes folders from crew records */}
							<button
								type="button"
								className="sp-tree-row mt-2 text-muted-foreground"
								onClick={() => setDecisionsOpen((v) => !v)}
							>
								{decisionsOpen ? <ChevronDown className="size-icon-xs" /> : <ChevronRight className="size-icon-xs" />}
								<span className="font-mono text-caption">
									{t("specs.tree.decisions", { count: decisionsQuery.data?.length ?? 0 })}
								</span>
							</button>
							{decisionsOpen
								? (decisionsQuery.data ?? []).map((rec) => (
										<div key={rec.id} className="truncate px-6 py-1 text-xs text-muted-foreground">
											D-{rec.number} {rec.title}
										</div>
									))
								: null}

							<button
								type="button"
								className="sp-tree-row text-muted-foreground"
								onClick={() => setChangesOpen((v) => !v)}
							>
								{changesOpen ? <ChevronDown className="size-icon-xs" /> : <ChevronRight className="size-icon-xs" />}
								<span className="font-mono text-caption">
									{t("specs.tree.changes", { count: changesQuery.data?.length ?? 0 })}
								</span>
							</button>
							{changesOpen
								? (changesQuery.data ?? []).map((rec) => (
										<div key={rec.id} className="truncate px-6 py-1 text-xs text-muted-foreground">
											C-{rec.number} {rec.title}
										</div>
									))
								: null}
						</div>

						<div className="border-t border-border px-3 py-2 font-mono text-caption text-muted-foreground">
							<div>{t("specs.sync.repoLabel")}</div>
							<div
								className={
									(treeQuery.data?.dirtyCount ?? 0) > 0
										? "text-[var(--bhq-warn,#f0a640)]"
										: "text-[var(--bhq-ok,#3fc08c)]"
								}
							>
								{(treeQuery.data?.dirtyCount ?? 0) > 0
									? t("specs.sync.dirtyCount", { count: treeQuery.data?.dirtyCount ?? 0 })
									: t("specs.sync.inSync", {
											branch: treeQuery.data?.branch || "main",
											sha: treeQuery.data?.headShortSha || "",
										})}
							</div>
						</div>
					</BridgePanel>

					{/* Center pane: rendered/edited spec */}
					{activeFeature ? (
						<>
							<BridgePanel tone="default" className="overflow-y-auto" data-testid="specs-doc-pane">
								<div className="flex flex-col gap-4 p-5">
									<div className="flex items-center gap-2 flex-wrap">
										<span className="font-mono text-sm font-semibold text-[var(--bhq-accent,#5f9dff)]">
											{activeFeature.featureId}
										</span>
										<h2 className="text-heading-sm font-normal text-foreground">{activeFeature.title}</h2>
										<Badge variant="outline">{activeFeature.status}</Badge>
										<span className="flex-1" />
										<Button
											type="button"
											variant="secondary"
											size="sm"
											data-testid="specs-toggle-history"
											onClick={() => setShowHistory((v) => !v)}
										>
											<History className="size-icon-sm" aria-hidden="true" />
											<span>{t("specs.action.history")}</span>
										</Button>
										{editing ? (
											<>
												<Button
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => setEditing(false)}
												>
													{t("specs.action.cancel")}
												</Button>
												<Button
													type="button"
													variant="primary"
													size="sm"
													disabled={saveMutation.isPending}
													data-testid="specs-save-commit"
													onClick={() => saveMutation.mutate()}
												>
													<Check className="size-icon-sm" aria-hidden="true" />
													<span>{t("specs.action.saveCommit")}</span>
												</Button>
											</>
										) : (
											<Button
												type="button"
												variant="secondary"
												size="sm"
												disabled={!fileQuery.data}
												data-testid="specs-edit-btn"
												onClick={() => {
													if (!fileQuery.data) return;
													setDraftContent(fileQuery.data.raw);
													setEditing(true);
												}}
											>
												<Pencil className="size-icon-sm" aria-hidden="true" />
												<span>{t("specs.action.edit")}</span>
											</Button>
										)}
									</div>

									<div className="flex items-center gap-2 font-mono text-caption text-muted-foreground flex-wrap">
										<span>{activeFeature.path}</span>
										{activeFeature.lastCommit ? <span>· {activeFeature.lastCommit}</span> : null}
										{activeFeature.owner ? <span>· {activeFeature.owner}</span> : null}
									</div>

									{activeFeature.recheckReason ? (
										<div className="flex items-center gap-2 rounded-sm border border-[var(--bhq-warn,#f0a640)] px-3 py-2 text-xs text-foreground">
											<AlertTriangle className="size-icon-sm text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
											<span className="flex-1">{t("specs.recheck.banner", { reason: activeFeature.recheckReason })}</span>
											<Button
												type="button"
												variant="secondary"
												size="xs"
												onClick={() => dismissRecheckMutation.mutate({ featureId: activeFeature.featureId })}
											>
												{t("specs.recheck.dismiss")}
											</Button>
										</div>
									) : null}

									{editing ? (
										<div className="min-h-[340px]" data-testid="specs-editor-wrap">
											<MarkdownEditor
												value={draftContent}
												onChange={setDraftContent}
												filePath={activeFeature.path}
											/>
										</div>
									) : (
										<>
											{fileQuery.data?.doc?.why ? (
												<div>
													<h3 className="mb-1 text-sm font-medium text-foreground">{t("specs.detail.why")}</h3>
													<p className="text-control text-muted-foreground leading-relaxed">
														{fileQuery.data.doc.why}
													</p>
												</div>
											) : null}

											<div>
												<h3 className="mb-2 text-sm font-medium text-foreground">
													{t("specs.detail.requirements")}
												</h3>
												{activeFeature.requirements.length === 0 ? (
													<p className="text-xs text-muted-foreground">{t("specs.detail.noRequirements")}</p>
												) : (
													activeFeature.requirements.map((req) => {
														const st = activeFeature.requirementStates?.find((rs) => rs.requirementId === req.id);
														return (
															<div key={req.id} className="sp-req-row" data-testid={`specs-req-${req.id}`}>
																<span className="font-mono text-caption font-semibold text-[var(--bhq-accent,#5f9dff)] shrink-0">
																	{req.id}
																</span>
																<div className="flex-1 min-w-0">
																	<div className="text-control text-foreground">{req.text}</div>
																	{st?.proofStepId || st?.proofCommit ? (
																		<div className="mt-1 flex items-center gap-3 font-mono text-caption text-muted-foreground">
																			{st.proofStepId ? (
																				<span className="inline-flex items-center gap-1">
																					<ListChecks className="size-icon-xs" aria-hidden="true" />
																					<span>{st.proofStepId}</span>
																				</span>
																			) : null}
																			{st.proofCommit ? (
																				<span className="inline-flex items-center gap-1">
																					<GitCommitHorizontal className="size-icon-xs" aria-hidden="true" />
																					<span>{st.proofCommit}</span>
																				</span>
																			) : null}
																		</div>
																	) : null}
																</div>
																{st?.state === "checked" ? (
																	<span className="inline-flex items-center gap-1 font-mono text-caption text-[var(--bhq-ok,#3fc08c)] shrink-0">
																		<CheckCheck className="size-icon-xs" aria-hidden="true" />
																		<span>{t("specs.reqState.checked")}</span>
																	</span>
																) : st?.state === "recheck" ? (
																	<span className="inline-flex items-center gap-2 shrink-0">
																		<span className="inline-flex items-center gap-1 font-mono text-caption text-[var(--bhq-warn,#f0a640)]">
																			<AlertTriangle className="size-icon-xs" aria-hidden="true" />
																			<span>{t("specs.reqState.recheck")}</span>
																		</span>
																		<Button
																			type="button"
																			variant="secondary"
																			size="xs"
																			disabled={dismissRecheckMutation.isPending}
																			data-testid={`specs-dismiss-req-recheck-${req.id}`}
																			onClick={() =>
																				dismissRecheckMutation.mutate({
																					featureId: activeFeature.featureId,
																					requirementId: req.id,
																				})
																			}
																		>
																			{t("specs.recheck.dismiss")}
																		</Button>
																	</span>
																) : (
																	<span className="font-mono text-caption text-muted-foreground shrink-0">
																		{t("specs.reqState.unchecked")}
																	</span>
																)}
															</div>
														);
													})
												)}
											</div>

											{fileQuery.data?.doc?.not_in_feature ? (
												<div>
													<h3 className="mb-1 text-sm font-medium text-foreground">
														{t("specs.detail.notInFeature")}
													</h3>
													<p className="text-control text-muted-foreground">
														{fileQuery.data.doc.not_in_feature}
													</p>
												</div>
											) : null}
										</>
									)}
								</div>
							</BridgePanel>

							{/* Right rail: Links OR History */}
							<BridgePanel tone="default" className="overflow-y-auto" data-testid="specs-side-rail">
								<div className="flex flex-col gap-3 p-4">
									{showHistory ? (
										<>
											<div className="flex items-center gap-1.5 font-mono text-caption text-muted-foreground">
												<History className="size-icon-xs" aria-hidden="true" />
												<span>{t("specs.history.title", { id: activeFeature.featureId })}</span>
											</div>
											{(historyQuery.data ?? []).map((ver) => (
												<div key={ver.sha} className="border-t border-border pt-2 text-xs">
													<div className="font-medium text-foreground">
														v{ver.version} · {ver.subject}
													</div>
													<div className="font-mono text-caption text-muted-foreground">
														{ver.author} · {ver.shortSha}
													</div>
												</div>
											))}
										</>
									) : (
										<>
											<div className="font-mono text-caption text-muted-foreground">{t("specs.links.heading")}</div>
											{activeFeature.partOf ? (
												<div className="border-t border-border pt-2">
													<div className="font-mono text-caption text-muted-foreground">{t("specs.links.partOf")}</div>
													<div className="mt-1 text-xs text-foreground">{activeFeature.partOf}</div>
												</div>
											) : null}
											{activeFeature.needs.length > 0 ? (
												<div className="border-t border-border pt-2">
													<div className="font-mono text-caption text-muted-foreground">{t("specs.links.needs")}</div>
													<div className="mt-1 flex flex-wrap gap-1">
														{activeFeature.needs.map((id) => (
															<Badge key={id} variant="outline">{id}</Badge>
														))}
													</div>
												</div>
											) : null}
											{(activeFeature.linkedPlans?.length ?? 0) > 0 ? (
												<div className="border-t border-border pt-2">
													<div className="font-mono text-caption text-muted-foreground">{t("specs.links.plans")}</div>
													{activeFeature.linkedPlans!.map((lp) => (
														<div key={lp.planId} className="mt-1 flex items-center justify-between gap-2 text-xs">
															<Button
																type="button"
																variant="quiet"
																size="xs"
																onClick={() => onOpenPlan?.(lp.planId)}
															>
																<FileText className="size-icon-xs" aria-hidden="true" />
																<span>{lp.title}</span>
															</Button>
															<span className="font-mono text-caption text-muted-foreground">
																{lp.done}/{lp.total}
															</span>
														</div>
													))}
												</div>
											) : null}
											{(activeFeature.pendingIn?.length ?? 0) > 0 ? (
												<div className="border-t border-border pt-2">
													<div className="font-mono text-caption text-muted-foreground">{t("specs.links.pendingIn")}</div>
													{activeFeature.pendingIn!.map((pend) => (
														<div key={pend.planId} className="mt-1 text-xs text-[var(--bhq-warn,#f0a640)]">
															{t("specs.links.pendingInItem", { plan: pend.planTitle })}
														</div>
													))}
												</div>
											) : null}
											{(activeFeature.unknownLinks?.length ?? 0) > 0 ? (
												<div className="border-t border-border pt-2">
													<div className="font-mono text-caption text-[var(--bhq-warn,#f0a640)]">
														{t("specs.links.unknownWarning", { ids: activeFeature.unknownLinks!.join(", ") })}
													</div>
												</div>
											) : null}
										</>
									)}
								</div>
							</BridgePanel>
						</>
					) : null}
				</div>
			)}

			{/* New feature dialog (uses shadcn DialogContent per DESIGN.md) */}
			<Dialog open={newDialogOpen} onOpenChange={setNewDialogOpen}>
				<DialogContent showCloseButton={false} className="max-w-md" data-testid="specs-new-dialog">
					<DialogHeader>
						<DialogTitle>{t("specs.newDialog.title")}</DialogTitle>
						<DialogDescription>{t("specs.newDialog.description")}</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-3 py-2">
						<div className="flex flex-col gap-1">
							<label htmlFor="spec-new-title" className="text-xs font-medium text-foreground">
								{t("specs.newDialog.titleLabel")}
							</label>
							<Input
								id="spec-new-title"
								value={newTitle}
								onChange={(e) => setNewTitle(e.target.value)}
								placeholder={t("specs.newDialog.titlePlaceholder")}
								data-testid="specs-new-title"
							/>
						</div>
						<div className="flex flex-col gap-1">
							<label htmlFor="spec-new-area" className="text-xs font-medium text-foreground">
								{t("specs.newDialog.areaLabel")}
							</label>
							<Input
								id="spec-new-area"
								value={newArea}
								onChange={(e) => setNewArea(e.target.value)}
								placeholder={t("specs.newDialog.areaPlaceholder")}
								data-testid="specs-new-area"
							/>
						</div>
						<div className="flex flex-col gap-1">
							<label htmlFor="spec-new-why" className="text-xs font-medium text-foreground">
								{t("specs.newDialog.whyLabel")}
							</label>
							<Input
								id="spec-new-why"
								value={newWhy}
								onChange={(e) => setNewWhy(e.target.value)}
								placeholder={t("specs.newDialog.whyPlaceholder")}
								data-testid="specs-new-why"
							/>
						</div>
						<div className="flex flex-col gap-1">
							<label htmlFor="spec-new-req" className="text-xs font-medium text-foreground">
								{t("specs.newDialog.reqLabel")}
							</label>
							<Input
								id="spec-new-req"
								value={newReq}
								onChange={(e) => setNewReq(e.target.value)}
								placeholder={t("specs.newDialog.reqPlaceholder")}
								data-testid="specs-new-req"
							/>
						</div>
					</div>
					<DialogFooter>
						<Button type="button" variant="secondary" onClick={() => setNewDialogOpen(false)}>
							{t("specs.action.cancel")}
						</Button>
						<Button
							type="button"
							variant="primary"
							disabled={createMutation.isPending || !newTitle.trim()}
							data-testid="specs-new-submit"
							onClick={() => createMutation.mutate()}
						>
							{t("specs.newDialog.createAndCommit")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
