// Fork addition (Team). The program's own page: what it may do, and whose
// messages are listened to.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamFrame } from "./TeamFrame";

const ORIGIN = "http://127.0.0.1:47800";

function openFrame() {
	render(<TeamFrame url={`${ORIGIN}/ui/settings`} title="Settings of Night shift" />);
	const frame = screen.getByTestId("team-frame") as HTMLIFrameElement;
	const page = frame.contentWindow as Window;
	const post = vi.spyOn(page, "postMessage").mockImplementation(() => undefined);
	const say = (data: unknown, from: { origin?: string; source?: Window } = {}) => act(() => void window.dispatchEvent(new MessageEvent("message", { data, origin: ORIGIN, source: page, ...from })));
	return { frame, post, say };
}

afterEach(() => {
	cleanup();
	document.documentElement.removeAttribute("data-theme");
});

describe("the program's page in a frame", () => {
	it("is locked down", () => {
		const { frame } = openFrame();
		expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
		expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
		expect(frame.getAttribute("allow")).toBe("");
	});

	it("is as tall as it asks, within reason", () => {
		const { frame, say } = openFrame();
		say({ type: "team:height", height: 812.4 });
		expect(frame.style.height).toBe("813px");
		say({ type: "team:height", height: 9_000_000 });
		expect(frame.style.height).toBe("20000px");
		for (const height of [-5, Number.NaN, "900", null]) say({ type: "team:height", height });
		expect(frame.style.height).toBe("20000px");
	});

	it("gets our colours when it is ready and when they change, and only at its own address", async () => {
		const { post, say } = openFrame();
		say({ type: "team:ready" });
		expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: "team:theme", mode: "dark" }), ORIGIN);
		await act(async () => document.documentElement.setAttribute("data-theme", "light"));
		expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "light" }), ORIGIN);
	});

	it("passes Escape on to the settings around it", () => {
		const { say } = openFrame();
		const onKey = vi.fn();
		document.addEventListener("keydown", onKey);
		say({ type: "team:escape" });
		document.removeEventListener("keydown", onKey);
		expect(onKey).toHaveBeenCalledWith(expect.objectContaining({ key: "Escape" }));
	});

	it("listens to nobody else", () => {
		const { frame, post, say } = openFrame();
		const before = frame.style.height;
		say({ type: "team:height", height: 900 }, { origin: "http://127.0.0.1:9999" });
		say({ type: "team:height", height: 900 }, { source: window });
		say({ type: "team:ready" }, { source: window });
		say(null);
		say("team:ready");
		expect(frame.style.height).toBe(before);
		expect(post).not.toHaveBeenCalled();
	});
});
