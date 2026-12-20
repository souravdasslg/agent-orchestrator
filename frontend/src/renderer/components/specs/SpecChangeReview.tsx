// Fork addition (Specs): proposal review view (diff, stale check, Reject / Reply / Accept and commit).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, FileText, History, MessageSquare } from "../app-icons";
import type { SpecProposal, SpecVersionEntry } from "../../lib/specs/specs-types";
import { BridgePanel } from "../fork/BridgePanel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SpecDiffViewer } from "./SpecDiffViewer";

export function SpecChangeReview({
	proposal,
	history,
	busy,
	onAccept,
	onReject,
	onReply,
	onClose,
}: {
	proposal: SpecProposal;
	history: readonly SpecVersionEntry[];
	busy: boolean;
	onAccept: () => void;
	onReject: (note: string) => void;
	onReply: (message: string) => Promise<unknown> | void;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const [replyOpen, setReplyOpen] = useState(false);
	const [replyText, setReplyText] = useState("");

	return (
		<div className="flex flex-1 min-h-0 gap-3" data-testid="spec-change-review">
			<BridgePanel tone="default" className="flex-1 overflow-y-auto">
				<div className="flex flex-col gap-4 p-5">
					<div className="flex items-center gap-2 flex-wrap">
						<h3 className="text-subtitle font-medium text-foreground">
							{t("specs.proposal.title", { who: proposal.proposedBy || "Agent", id: proposal.featureId })}
						</h3>
						<Badge variant="outline">{t("specs.proposal.waitingBadge")}</Badge>
						<span className="flex-1" />
						<Button type="button" variant="quiet" size="sm" onClick={onClose}>
							{t("specs.proposal.backToFile")}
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

					<div className="flex items-center gap-2 rounded-sm bg-muted px-3 py-2 font-mono text-caption text-muted-foreground">
						<FileText className="size-icon-xs" aria-hidden="true" />
						<span>{proposal.relPath}</span>
					</div>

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
							<span>{t("specs.proposal.acceptAndCommit")}</span>
						</Button>
					</div>
				</div>
			</BridgePanel>

			<BridgePanel tone="default" className="w-[280px] shrink-0 overflow-y-auto">
				<div className="flex flex-col gap-3 p-4">
					<div className="flex items-center gap-1.5 font-mono text-caption text-muted-foreground">
						<History className="size-icon-xs" aria-hidden="true" />
						<span>{t("specs.history.title", { id: proposal.featureId })}</span>
					</div>
					{history.map((ver) => (
						<div key={ver.sha} className="flex flex-col gap-0.5 border-t border-border pt-2 text-xs">
							<div className="flex items-center gap-2">
								<span className="font-mono text-caption font-semibold text-foreground">v{ver.version}</span>
								<span className="truncate text-foreground">{ver.subject}</span>
							</div>
							<span className="font-mono text-caption text-muted-foreground">
								{ver.author} · {ver.shortSha}
							</span>
						</div>
					))}
				</div>
			</BridgePanel>
		</div>
	);
}
