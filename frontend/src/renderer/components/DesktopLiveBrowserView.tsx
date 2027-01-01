import {
	useEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
	type ClipboardEvent,
	type FormEvent,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { liveBrowser, type LiveBrowser, type LiveBrowserDialog } from "../lib/daemon-browser";
import { isMacPlatform } from "../lib/platform";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const POINTER_BUTTONS = ["left", "middle", "right"];
const WHEEL_LINE_PX = 16;
// Every other shortcut stays with the app.
const PAGE_SHORTCUTS = new Set(["a", "z", "arrowleft", "arrowright", "arrowup", "arrowdown", "backspace", "enter"]);

function modifiersOf(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): string[] {
	return [event.altKey && "alt", event.ctrlKey && "control", event.metaKey && "meta", event.shiftKey && "shift"].filter(
		(name): name is string => Boolean(name),
	);
}

/** The page the daemon's Chrome is drawing for this session, live and interactive. */
export function DesktopLiveBrowserView({ sessionId }: { sessionId: string }) {
	const browser = useMemo(() => liveBrowser(sessionId), [sessionId]);
	const page = useSyncExternalStore(
		useMemo(() => (listener: () => void) => browser.onPage(listener), [browser]),
		() => browser.page,
	);
	const canvasRef = useLivePicture(browser);
	return (
		<div className="absolute inset-0 overflow-hidden bg-background" data-testid="desktop-live-browser">
			<canvas aria-hidden="true" className="block h-full w-full" ref={canvasRef} />
			<PageInput browser={browser} label={page.title || page.url} />
			{page.dialog ? <PageDialog browser={browser} dialog={page.dialog} key={page.dialog.message} /> : null}
		</div>
	);
}

function useLivePicture(browser: LiveBrowser) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const observer = new ResizeObserver(([entry]) => browser.setSize(entry.contentRect.width, entry.contentRect.height));
		observer.observe(canvas);
		const context = canvas.getContext("2d");
		let stopped = false;
		let painting = false;
		let waiting: Blob | null | undefined;
		const paint = async (jpeg: Blob | null) => {
			waiting = jpeg;
			if (painting) return;
			painting = true;
			while (waiting !== undefined && !stopped) {
				const next = waiting;
				waiting = undefined;
				if (!next) {
					context?.clearRect(0, 0, canvas.width, canvas.height);
					continue;
				}
				const picture = await createImageBitmap(next).catch(() => null);
				if (!picture || stopped) continue;
				if (canvas.width !== picture.width || canvas.height !== picture.height) {
					canvas.width = picture.width;
					canvas.height = picture.height;
				}
				context?.drawImage(picture, 0, 0);
				picture.close();
			}
			painting = false;
		};
		const stopFrames = browser.onFrame((jpeg) => void paint(jpeg));
		return () => {
			stopped = true;
			stopFrames();
			observer.disconnect();
		};
	}, [browser]);
	return canvasRef;
}

/**
 * A see-through text field over the picture. Being a real field is what makes
 * paste, dictation and typing in other languages work, and it keeps the app's
 * single-key shortcuts from firing while someone types into the page.
 */
function PageInput({ browser, label }: { browser: LiveBrowser; label: string }) {
	const ref = useRef<HTMLTextAreaElement>(null);
	const heldKeys = useRef(new Map<string, string>());
	const move = useRef<{ frame: number; send: () => void } | null>(null);

	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		let frame = 0;
		let deltaX = 0;
		let deltaY = 0;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX : 1;
			deltaX += event.deltaX * unit;
			deltaY += event.deltaY * unit;
			if (frame) return;
			const point = pointIn(element, event);
			const modifiers = modifiersOf(event);
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				browser.input({ kind: "wheel", ...point, deltaX: -deltaX, deltaY: -deltaY, modifiers });
				deltaX = 0;
				deltaY = 0;
			});
		};
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => {
			element.removeEventListener("wheel", onWheel);
			window.cancelAnimationFrame(frame);
		};
	}, [browser]);

	const flushMove = () => {
		if (!move.current) return;
		window.cancelAnimationFrame(move.current.frame);
		move.current.send();
		move.current = null;
	};
	const pointer = (phase: "down" | "up", event: PointerEvent<HTMLTextAreaElement>) => {
		flushMove();
		const button = POINTER_BUTTONS[event.button];
		if (button) browser.input({ kind: "pointer", phase, ...pointIn(event.currentTarget, event), button, modifiers: modifiersOf(event) });
	};
	const onPointerMove = (event: PointerEvent<HTMLTextAreaElement>) => {
		const input = { kind: "pointer", phase: "move", ...pointIn(event.currentTarget, event), button: "left", modifiers: modifiersOf(event) } as const;
		if (move.current) window.cancelAnimationFrame(move.current.frame);
		move.current = { frame: window.requestAnimationFrame(flushMove), send: () => browser.input(input) };
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.nativeEvent.isComposing || event.key === "Process" || event.key === "Dead") return;
		const shortcut = isMacPlatform() ? event.metaKey : event.ctrlKey;
		const key = event.key.toLowerCase();
		if (shortcut) {
			// The paste event that follows carries the text.
			if (key === "v") return;
			if (key === "c" || key === "x") browser.input({ kind: "copy", cut: key === "x" });
			else if (key === "r" && !event.shiftKey) browser.send({ type: "navigate", payload: { action: "reload" } });
			else if (key === "[" || key === "]") browser.send({ type: "navigate", payload: { action: key === "[" ? "back" : "forward" } });
			else if (!PAGE_SHORTCUTS.has(key)) return;
			else {
				// macOS never reports a key's release while Command is held.
				const input = { kind: "key", key: event.key, code: event.code, modifiers: modifiersOf(event) } as const;
				browser.input({ ...input, phase: "down" });
				browser.input({ ...input, phase: "up" });
			}
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		heldKeys.current.set(event.code, event.key);
		browser.input({ kind: "key", phase: "down", key: event.key, code: event.code, modifiers: modifiersOf(event) });
	};
	const releaseKey = (code: string, modifiers: string[]) => {
		const key = heldKeys.current.get(code);
		if (key === undefined) return;
		heldKeys.current.delete(code);
		browser.input({ kind: "key", phase: "up", key, code, modifiers });
	};
	const sendTyped = (element: HTMLTextAreaElement) => {
		if (element.value) browser.insertText(element.value);
		element.value = "";
	};
	const onCopy = (cut: boolean) => (event: ClipboardEvent<HTMLTextAreaElement>) => {
		event.preventDefault();
		browser.input({ kind: "copy", cut });
	};

	return (
		<textarea
			aria-label={label}
			autoCapitalize="off"
			autoComplete="off"
			autoCorrect="off"
			className="absolute inset-0 h-full w-full cursor-default resize-none overflow-hidden border-0 bg-transparent p-0 opacity-0 outline-none"
			data-testid="desktop-live-browser-input"
			onBlur={() => [...heldKeys.current.keys()].forEach((code) => releaseKey(code, []))}
			onCompositionEnd={(event) => sendTyped(event.currentTarget)}
			onContextMenu={(event) => event.preventDefault()}
			onCopy={onCopy(false)}
			onCut={onCopy(true)}
			onInput={(event) => {
				if (!(event.nativeEvent as InputEvent).isComposing) sendTyped(event.currentTarget);
			}}
			onKeyDown={onKeyDown}
			onKeyUp={(event) => releaseKey(event.code, modifiersOf(event))}
			onMouseDown={(event) => event.preventDefault()}
			onPaste={(event) => {
				event.preventDefault();
				browser.insertText(event.clipboardData.getData("text/plain"));
			}}
			onPointerCancel={(event) => pointer("up", event)}
			onPointerDown={(event) => {
				event.currentTarget.focus({ preventScroll: true });
				event.currentTarget.setPointerCapture(event.pointerId);
				pointer("down", event);
			}}
			onPointerMove={onPointerMove}
			onPointerUp={(event) => pointer("up", event)}
			ref={ref}
			spellCheck={false}
		/>
	);
}

function pointIn(element: Element, event: { clientX: number; clientY: number }): { x: number; y: number } {
	const box = element.getBoundingClientRect();
	const fraction = (offset: number, size: number) => Math.min(Math.max(offset / Math.max(size, 1), 0), 1);
	return { x: fraction(event.clientX - box.left, box.width), y: fraction(event.clientY - box.top, box.height) };
}

/** A page's alert, confirm or prompt. The page is frozen until it is answered. */
function PageDialog({ browser, dialog }: { browser: LiveBrowser; dialog: LiveBrowserDialog }) {
	const { t } = useTranslation();
	const answer = (accept: boolean, text = "") => browser.send({ type: "dialog", payload: { accept, text } });
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		answer(true, String(new FormData(event.currentTarget).get("answer") ?? ""));
	};
	return (
		<form
			aria-label={dialog.message}
			className="absolute inset-x-3 top-3 mx-auto flex max-w-md flex-col gap-3 rounded-lg border border-border bg-(--popover) p-4 shadow-(--shadow-popover)"
			data-testid="desktop-live-browser-dialog"
			onSubmit={submit}
			role="alertdialog"
		>
			<p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground">{dialog.message}</p>
			{dialog.type === "prompt" ? <Input aria-label={dialog.message} autoFocus defaultValue={dialog.defaultPrompt} name="answer" /> : null}
			<div className="flex justify-end gap-2">
				{dialog.type === "alert" ? null : (
					<Button onClick={() => answer(false)} size="sm" type="button" variant="secondary">
						{t("confirm.cancel")}
					</Button>
				)}
				<Button autoFocus={dialog.type !== "prompt"} size="sm" type="submit" variant="primary">
					{t("firstRun.continue")}
				</Button>
			</div>
		</form>
	);
}
