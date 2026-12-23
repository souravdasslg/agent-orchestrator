// Fork addition (Specs): proposal review view (diff, stale check, Reject / Reply / Accept).
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatTimeCompact } from "../../lib/format-time";
import { AlertTriangle, Check, History, MessageSquare } from "../app-icons";
import { SPECS_QUERY_ROOT, useSpecHistory, useSpecsClient } from "../../lib/specs/specs-client";
import type { SpecProposal } from "../../lib/specs/specs-types";
import { BridgePanel } from "../fork/BridgePanel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SpecDiffViewer } from "./SpecDiffViewer";

export function SpecChangeReview({
	projectId,
	proposal,
	featureTitle,
	busy,
	onAccept,
	onReject,
	onReply,
	onClose,
}: {
	projectId: string;
	proposal: SpecProposal;
	featureTitle?: string;
	busy: boolean;
	onAccept: () => void;
	onReject: (note: string) => void;
	onReply: (message: string) => Promise<unknown> | void;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const client = useSpecsClient();
	const history = useSpecHistory(projectId, proposal.relPath).data ?? [];
	const proposed = useQuery({
		queryKey: [...SPECS_QUERY_ROOT, "parse-proposal", proposal.id, proposal.newText],
		queryFn: ({ signal }) => client.parseMarkdown!(proposal.newText, signal),
		enabled: !featureTitle && Boolean(client.parseMarkdown),
		staleTime: Number.POSITIVE_INFINITY,
	});
	const title = featureTitle ?? proposed.data?.doc?.title ?? proposal.featureId;
	const [replyOpen, setReplyOpen] = useState(false);
	const [replyText, setReplyText] = useState("");

	return (
		<div className="sp-review" data-testid="spec-change-review">
			<BridgePanel className="sp-panel" faceClassName="sp-scroll">
				<div className="flex flex-col gap-4 p-5">
					<div className="flex items-center gap-2 flex-wrap">
						<h3 className="text-subtitle font-medium text-foreground">
							{t("specs.proposal.title", { who: proposal.proposedBy || "Agent", title })}
						</h3>
						<Badge variant="outline">{t("specs.proposal.waitingBadge")}</Badge>
						<span className="flex-1" />
						<Button type="button" variant="quiet" size="sm" onClick={onClose}>
							{t("specs.proposal.back")}
						</Button>
					</div>

					{proposal.reason ? (
						<p className="text-xs text-muted-foreground leading-relaxed">{proposal.reason}</p>
					) : null}

					{proposal.stale ? (
						<div
							className="flex items-center gap-2 rounded-sm border border-[var(--bhq-warn,#f0a640)] px-3 py-2 text-xs text-foreground"
							data-testid="spec-proposal-stale-banner"
						>
							<AlertTriangle className="size-icon-sm shrink-0 text-[var(--bhq-warn,#f0a640)]" aria-hidden="true" />
							<span>{t("specs.proposal.staleWarning")}</span>
						</div>
					) : null}

					<SpecDiffViewer patch={proposal.patch ?? ""} path={proposal.relPath} />

					{replyOpen ? (
						<div className="flex items-center gap-2">
							<Input
								value={replyText}
								onChange={(e) => setReplyText(e.target.value)}
								placeholder={t("specs.proposal.replyPlaceholder")}
								data-testid="spec-proposal-reply-input"
							/>
							<Button
								type="button"
								variant="primary"
								size="sm"
								disabled={busy || !replyText.trim()}
								onClick={async () => {
									try {
										await onReply(replyText.trim());
										setReplyText("");
										setReplyOpen(false);
									} catch {
										// Error surfaced by parent actionError banner; preserve draft text.
									}
								}}
							>
								{t("specs.proposal.sendReply")}
							</Button>
						</div>
					) : null}

					<div className="flex items-center gap-2 border-t border-border pt-3 flex-wrap">
						<Button
							type="button"
							variant="secondary"
							size="sm"
							disabled={busy}
							data-testid="spec-proposal-reject"
							onClick={() => onReject(replyText.trim())}
						>
							{t("specs.proposal.reject")}
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							disabled={busy}
							data-testid="spec-proposal-reply"
							onClick={() => setReplyOpen((prev) => !prev)}
						>
							<MessageSquare className="size-icon-sm" aria-hidden="true" />
							<span>{t("specs.proposal.reply")}</span>
						</Button>
						<span className="flex-1" />
						<Button
							type="button"
							variant="primary"
							size="sm"
							disabled={busy || Boolean(proposal.stale)}
							data-testid="spec-proposal-accept"
							onClick={onAccept}
						>
							<Check className="size-icon-sm" aria-hidden="true" />
							<span>{t("specs.proposal.accept")}</span>
						</Button>
					</div>
				</div>
			</BridgePanel>

			<BridgePanel className="sp-panel" faceClassName="sp-scroll">
				<div className="flex flex-col gap-3 p-4">
					<div className="flex items-center gap-1.5 font-mono text-caption text-muted-foreground">
						<History className="size-icon-xs" aria-hidden="true" />
						<span>{t("specs.history.title", { title })}</span>
					</div>
					{history.map((ver) => (
						<div key={ver.version} className="flex flex-col gap-0.5 border-t border-border pt-2 text-xs">
							<div className="flex items-center gap-2">
								<span className="shrink-0 font-mono text-caption font-semibold text-foreground">v{ver.version}</span>
								<span className="min-w-0 truncate text-foreground" title={ver.summary}>{ver.summary}</span>
							</div>
							<span className="font-mono text-caption text-muted-foreground">
								{ver.author || t("specs.history.you")} · {formatTimeCompact(ver.createdAt, { longUnits: true })}
							</span>
						</div>
					))}
				</div>
			</BridgePanel>
		</div>
	);
}
