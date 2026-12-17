// Fork addition (Shell). Bridge stacked toasts with signal tones (ok, amber
// needs-you, hot error, default info), single action button (e.g. Undo or
// Answer), pause on hover/focus/hidden window, and animated countdown bar.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bell, Check, CircleX } from "@/components/app-icons";
import { useDocumentVisible } from "../../lib/document-visibility";
import { clearNeedsYouToastMarker, isNeedsYouToast } from "../../lib/shell/fork-toast";
import { uiUsage, useTelemetrySurface } from "../../lib/ui-usage-telemetry";
import { type GlobalToast as Toast, useUiStore } from "../../stores/ui-store";
import { BridgePanel, type BridgePanelTone } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { CloseButton } from "../ui/close-button";
import "./states-and-system.css";

const TOAST_DISMISS_MS = 3_500;
const ERROR_TOAST_DISMISS_MS = 8_000;

export function ShellGlobalToast({ toasts }: { toasts: readonly Toast[] }) {
	if (toasts.length === 0) return null;

	return (
		<>
			<ShellToastStack
				placement="top-center"
				toasts={toasts.filter((toast) => toast.placement === "top-center")}
			/>
			<ShellToastStack
				placement="bottom-center"
				toasts={toasts.filter((toast) => toast.placement === "bottom-center")}
			/>
			<ShellToastStack
				placement="bottom-right"
				toasts={toasts.filter((toast) => !toast.placement || toast.placement === "bottom-right")}
			/>
		</>
	);
}

function ShellToastStack({
	placement,
	toasts,
}: {
	placement: NonNullable<Toast["placement"]>;
	toasts: readonly Toast[];
}) {
	if (toasts.length === 0) return null;
	return (
		<div
			className="bhq-toast-stack"
			data-placement={placement}
			data-browser-native-overlay="true"
			data-state="open"
			data-testid={`shell-toast-stack-${placement}`}
		>
			{toasts.slice().reverse().map((toast) => (
				<ShellToastItem key={toast.nonce} toast={toast} />
			))}
		</div>
	);
}

function ShellToastItem({ toast }: { toast: Toast }) {
	const { t } = useTranslation();
	const [exiting, setExiting] = useState(false);
	const [paused, setPaused] = useState(false);
	const dismissGlobalToast = useUiStore((state) => state.dismissGlobalToast);
	const visible = useDocumentVisible();
	useTelemetrySurface("toast");

	const isError = toast.tone === "error";
	const isSuccess = toast.tone === "success";
	const isNeedsYou = !isError && !isSuccess && isNeedsYouToast(toast);
	const dismissMs = toast.durationMs ?? (isError ? ERROR_TOAST_DISMISS_MS : TOAST_DISMISS_MS);

	const panelTone: BridgePanelTone = isError
		? "hot"
		: isNeedsYou
			? "amber"
			: isSuccess
				? "ok"
				: "default";
	const signalTone = isError ? "hot" : isNeedsYou ? "warn" : isSuccess ? "ok" : "info";

	useEffect(() => () => clearNeedsYouToastMarker(toast.nonce), [toast.nonce]);

	useEffect(() => {
		if (paused || !visible || dismissMs === 0) return;
		const exitTimer = window.setTimeout(() => setExiting(true), Math.max(0, dismissMs - 180));
		const dismissTimer = window.setTimeout(() => {
			clearNeedsYouToastMarker(toast.nonce);
			dismissGlobalToast(toast.nonce);
		}, dismissMs);
		return () => {
			window.clearTimeout(exitTimer);
			window.clearTimeout(dismissTimer);
		};
	}, [dismissGlobalToast, dismissMs, paused, toast.nonce, visible]);

	const dismiss = () => {
		clearNeedsYouToastMarker(toast.nonce);
		dismissGlobalToast(toast.nonce);
	};

	const runAction = () => {
		toast.action?.run();
		dismiss();
	};

	const showClose = toast.dismissible || toast.compact || isNeedsYou || isError;

	return (
		<section
			aria-live={isError ? "assertive" : "polite"}
			role={isError ? "alert" : "status"}
			className={`bhq-toast-wrap ${exiting ? "toast-exit" : "toast-enter"}`}
			data-slot="toast"
			data-bhq-toast="true"
			data-toast-tone={isNeedsYou ? "needs-you" : (toast.tone ?? "info")}
			data-global-toast=""
			data-compact={toast.compact ? "" : undefined}
			data-telemetry-surface="toast"
			onMouseEnter={() => setPaused(true)}
			onMouseLeave={() => setPaused(false)}
			onFocus={() => setPaused(true)}
			onBlur={() => setPaused(false)}
		>
			<BridgePanel tone={panelTone} faceClassName="bhq-toast-face">
				<span className="bhq-toast-icon" data-tone={signalTone} aria-hidden="true">
					{isNeedsYou ? (
						<span className="bhq-toast-q">?</span>
					) : isError ? (
						<CircleX className="size-icon-lg" />
					) : isSuccess ? (
						<Check className="size-icon-lg" />
					) : (
						<Bell className="size-icon-md" />
					)}
				</span>

				<div className="bhq-toast-tx">
					<p className="bhq-toast-title">{toast.title}</p>
					{toast.body ? <p className="bhq-toast-sub">{toast.body}</p> : null}
					{toast.action && !toast.compact ? (
						<div className="bhq-toast-act">
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-bhq-tone={isNeedsYou ? "warn" : undefined}
								data-telemetry-id="toast.action"
								data-toast-action=""
								onClick={runAction}
							>
								{toast.action.label}
							</Button>
						</div>
					) : null}
				</div>

				{toast.compact && toast.action ? (
					<CloseButton aria-label={toast.action.label} onClick={runAction} size="icon-xs" data-toast-action="" />
				) : showClose ? (
					<CloseButton
						aria-label={t("shortcut.dismissNotification")}
						data-telemetry-id="toast.dismiss"
						onClick={() => {
							uiUsage.dismissed("toast");
							dismiss();
						}}
						size="icon-xs"
					/>
				) : null}

				{dismissMs > 0 ? (
					<span className="bhq-toast-timer" aria-hidden="true">
						<span
							className="bhq-toast-timer-bar"
							data-tone={signalTone}
							data-paused={paused || !visible ? "true" : "false"}
							style={{ animationDuration: `${dismissMs}ms` }}
						/>
					</span>
				) : null}
			</BridgePanel>
		</section>
	);
}
