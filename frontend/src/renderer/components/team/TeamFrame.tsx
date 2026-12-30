// Fork addition (Team). A settings page that the team program draws itself. It
// runs in a frame that can reach only its own address, and is told nothing but
// the project in its URL and this app's colours.
import { useCallback, useEffect, useRef, useState } from "react";

const HEIGHT = { start: 320, max: 20_000 };

/** The page's names for our colours. */
const COLORS = {
	main: "--bhq-bg-main", panel: "--bhq-panel", solid: "--bhq-panel-solid", raised: "--bhq-raised", field: "--bhq-field", hover: "--bhq-hover",
	line: "--bhq-line", edge: "--bhq-edge", hi: "--bhq-edge-hi", fg: "--bhq-fg", fg2: "--bhq-fg2", muted: "--bhq-muted",
	faint: "--bhq-faint", idle: "--bhq-faint", accent: "--bhq-accent", fill: "--bhq-accent-fill", onfill: "--bhq-accent-fg",
	ok: "--bhq-ok-text", warn: "--bhq-warn-text", hot: "--bhq-hot-text",
} as const;

const themeMode = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

function themeMessage() {
	const styles = getComputedStyle(document.documentElement);
	const tokens = Object.fromEntries(Object.entries(COLORS).map(([name, variable]) => [name, styles.getPropertyValue(variable).trim()]));
	return { type: "team:theme", mode: themeMode(), tokens };
}

export function TeamFrame({ url, title }: { url: string; title: string }) {
	const frameRef = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(HEIGHT.start);
	const [mode, setMode] = useState(themeMode);
	const origin = new URL(url).origin;

	const tellTheme = useCallback(() => {
		setMode(themeMode());
		frameRef.current?.contentWindow?.postMessage(themeMessage(), origin);
	}, [origin]);

	useEffect(() => {
		const onMessage = (event: MessageEvent) => {
			const frame = frameRef.current;
			if (!frame || event.source !== frame.contentWindow || event.origin !== origin) return;
			const message = event.data as { type?: unknown; height?: unknown } | null;
			if (message?.type === "team:ready") tellTheme();
			else if (message?.type === "team:height" && typeof message.height === "number" && message.height > 0) setHeight(Math.min(HEIGHT.max, Math.ceil(message.height)));
			else if (message?.type === "team:escape") {
				// Escape inside the page does what it does around it.
				window.focus();
				frame.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			}
		};
		window.addEventListener("message", onMessage);
		const observer = new MutationObserver(tellTheme);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-bhq-material"] });
		return () => {
			window.removeEventListener("message", onMessage);
			observer.disconnect();
		};
	}, [origin, tellTheme]);

	return (
		<iframe
			ref={frameRef}
			src={url}
			title={title}
			// The page needs its own origin to talk to its own program. That is never this app's origin, so it can't reach out of the frame.
			sandbox="allow-scripts allow-same-origin allow-forms"
			allow=""
			referrerPolicy="no-referrer"
			className="block w-full border-0"
			// The frame is only see-through while both sides agree on dark or light.
			style={{ height, colorScheme: mode }}
			data-testid="team-frame"
		/>
	);
}
