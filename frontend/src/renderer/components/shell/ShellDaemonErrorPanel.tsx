// Fork addition (Shell). Bridge background-service-unreachable panel with
// Retry, Show logs, Diagnostics, and Copy details.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	Bot,
	Copy,
	RotateCw,
	ScrollText,
	ShieldCheck,
	WifiOff,
	X,
} from "@/components/app-icons";
import type { DaemonStatus } from "../../../shared/daemon-status";
import { isSlowDaemonStartupStatus } from "../../../shared/daemon-startup-status";
import { aoBridge } from "../../lib/bridge";
import { daemonFailureHint, daemonFailureMessage } from "../../lib/daemon-failure";
import { isMacPlatform } from "../../lib/platform";
import { startProblemReport } from "../../lib/report-problem";
import { uiUsage } from "../../lib/ui-usage-telemetry";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { BrandTile } from "./BrandMark";
import "./states-and-system.css";

function canRestartDaemon(status: DaemonStatus, slowStartup: boolean): boolean {
	if (slowStartup || status.exitReason === "schema_newer") return false;
	return (
		status.code === "not_ready" ||
		status.code === "binary_missing" ||
		status.code === "spawn_failed" ||
		status.code === "exited" ||
		status.code === "identity_mismatch" ||
		status.code === "daemon_unreachable"
	);
}

export function ShellDaemonErrorPanel({ status }: { status: DaemonStatus }) {
	const { t } = useTranslation();
	const [logsOpen, setLogsOpen] = useState(false);
	const [copied, setCopied] = useState(false);
	const [restarting, setRestarting] = useState(false);
	const [restartError, setRestartError] = useState<string | null>(null);
	const [reporting, setReporting] = useState(false);
	const [reportError, setReportError] = useState<string | null>(null);
	const copiedTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

	const slowStartup = isSlowDaemonStartupStatus(status);
	const schemaNewer = status.exitReason === "schema_newer";
	const details = status.details?.trim() ?? "";
	const rawMessage = daemonFailureMessage(status, t);
	const hint = slowStartup ? "" : daemonFailureHint(status, t);
	const canRestart = canRestartDaemon(status, slowStartup);

	const title = slowStartup
		? t("shell.daemonError.slowStartTitle")
		: schemaNewer
			? t("shell.daemonError.schemaNewerTitle")
			: t("shell.daemonError.title");

	const body = schemaNewer
		? t("shell.daemonError.schemaNewerBody")
		: isMacPlatform()
			? t("shell.daemonError.bodyMac")
			: t("shell.daemonError.bodyOther");

	useEffect(() => {
		if (!slowStartup) {
			uiUsage.errorShown(
				"daemon_unavailable",
				"banner",
				undefined,
				status.code ? status.code.toUpperCase() : undefined,
			);
		}
	}, [slowStartup, status.code]);

	useEffect(() => {
		setCopied(false);
		return () => {
			if (copiedTimeout.current !== null) clearTimeout(copiedTimeout.current);
		};
	}, [details, status.code]);

	const handleRetry = async () => {
		setRestarting(true);
		setRestartError(null);
		try {
			const nextStatus = await aoBridge.daemon.restart();
			if (nextStatus.state === "error" || nextStatus.state === "stopped") {
				setRestartError(daemonFailureMessage(nextStatus, t));
			}
		} catch (error) {
			setRestartError(error instanceof Error ? error.message : t("daemon.restartFailed"));
		} finally {
			setRestarting(false);
		}
	};

	const handleDiagnostics = async () => {
		setReporting(true);
		setReportError(null);
		const failure = await startProblemReport(status.state);
		setReporting(false);
		if (failure) setReportError(failure);
	};

	const handleCopyDetails = async () => {
		const lines = [
			title,
			status.port ? `127.0.0.1:${status.port}` : "",
			status.code ? t("daemon.details.code", { code: status.code }) : "",
			t("daemon.details.message", { message: rawMessage }),
			hint,
			details ? `\n${t("daemon.details.heading", { details })}` : "",
		];
		await aoBridge.clipboard.writeText(lines.filter(Boolean).join("\n"));
		setCopied(true);
		if (copiedTimeout.current !== null) clearTimeout(copiedTimeout.current);
		copiedTimeout.current = setTimeout(() => {
			setCopied(false);
			copiedTimeout.current = null;
		}, 2_000);
	};

	const endpointLabel = status.port ? `127.0.0.1:${status.port}` : undefined;

	return (
		<div
			className="bhq-err-backdrop"
			data-slow-startup={slowStartup ? "true" : "false"}
			data-testid="shell-daemon-error-panel"
		>
			{!slowStartup ? <BridgeHorizon /> : null}
			<section
				aria-live={slowStartup ? "polite" : "assertive"}
				role={slowStartup ? "status" : "alert"}
				className="bhq-err-wrap"
			>
				<BridgePanel tone={slowStartup ? "amber" : "hot"} faceClassName="bhq-err-face">
					<div className="bhq-err-head">
						<span className="bhq-err-status" data-tone={slowStartup ? "warn" : "hot"}>
							<span data-bhq-lamp={slowStartup ? "warn" : "hot"} aria-hidden="true" />
							<span>
								{slowStartup
									? t("shell.daemonError.statusSlowStart")
									: t("shell.daemonError.statusNotAnswering")}
							</span>
						</span>
					</div>

					{!slowStartup ? (
						<div className="bhq-err-wire" aria-hidden="true">
							<div className="bhq-err-node">
								<span className="bhq-err-node-box">
									<BrandTile size={22} />
								</span>
								<span>{t("shell.daemonError.nodeWindow")}</span>
							</div>
							<span className="bhq-err-line">
								<span className="bhq-err-line-badge">
									<X className="size-icon-xs" />
								</span>
							</span>
							<div className="bhq-err-node" data-node-state="bad">
								<span className="bhq-err-node-box">
									<WifiOff className="size-icon-lg" />
								</span>
								<span>{t("shell.daemonError.nodeService")}</span>
							</div>
							<span className="bhq-err-line" data-line-state="muted" />
							<div className="bhq-err-node" data-node-state="pending">
								<span className="bhq-err-node-box">
									<Bot className="size-icon-lg" />
								</span>
								<span>{t("shell.daemonError.nodeSessions")}</span>
							</div>
						</div>
					) : null}

					<h2 className="bhq-err-title">{title}</h2>
					<p className="bhq-err-body">{body}</p>

					{!slowStartup && !schemaNewer ? (
						<div className="bhq-err-safe">
							<ShieldCheck className="size-icon-sm shrink-0" aria-hidden="true" />
							<span>{t("shell.daemonError.safeNote")}</span>
						</div>
					) : null}

					<div className="bhq-err-acts">
						{canRestart ? (
							<Button
								type="button"
								variant="primary"
								disabled={restarting}
								data-telemetry-id="daemon_banner.retry"
								data-testid="shell-daemon-retry"
								onClick={() => void handleRetry()}
							>
								<RotateCw className="size-icon-sm" aria-hidden="true" />
								<span>{restarting ? t("shell.daemonError.retrying") : t("shell.daemonError.retry")}</span>
							</Button>
						) : null}

						<Button
							type="button"
							variant="secondary"
							data-testid="shell-daemon-logs-toggle"
							aria-expanded={logsOpen}
							onClick={() => setLogsOpen((open) => !open)}
						>
							<ScrollText className="size-icon-sm" aria-hidden="true" />
							<span>{logsOpen ? t("shell.daemonError.hideLogs") : t("shell.daemonError.showLogs")}</span>
						</Button>

						<Button
							type="button"
							variant="secondary"
							disabled={reporting}
							data-testid="shell-daemon-diagnostics"
							onClick={() => void handleDiagnostics()}
						>
							<span>
								{reporting
									? t("shell.daemonError.openingDiagnostics")
									: t("shell.daemonError.diagnostics")}
							</span>
						</Button>

						<span className="bhq-err-acts-spacer" />

						<Button
							type="button"
							variant="quiet"
							data-testid="shell-daemon-copy-details"
							onClick={() => void handleCopyDetails()}
						>
							<Copy className="size-icon-sm" aria-hidden="true" />
							<span>{copied ? t("shell.daemonError.copied") : t("shell.daemonError.copyDetails")}</span>
						</Button>
					</div>

					{restartError ? (
						<p className="bhq-err-inline-error" role="status">
							{restartError}
						</p>
					) : null}
					{reportError ? (
						<p className="bhq-err-inline-error" role="status">
							{reportError}
						</p>
					) : null}

					<div className="bhq-err-det" data-testid="shell-daemon-details">
						<div>
							{endpointLabel ? <span>{`${endpointLabel} · `}</span> : null}
							{status.code ? <span className="bhq-err-det-code">{status.code}</span> : null}
							{status.code && rawMessage ? " · " : null}
							{rawMessage ? <span className="bhq-err-det-msg">{rawMessage}</span> : null}
						</div>
						{hint ? <div>{hint}</div> : null}
						{logsOpen ? (
							<pre className="bhq-err-logs" data-testid="shell-daemon-logs">
								{details || t("shell.daemonError.noLogs")}
							</pre>
						) : null}
					</div>
				</BridgePanel>
			</section>
		</div>
	);
}
