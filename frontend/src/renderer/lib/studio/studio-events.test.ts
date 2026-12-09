// Fork addition (Crew): tests that the pop-out Studio window connects to the daemon event stream.

import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { connectStudioEvents } from "./studio-events";

describe("studio-events", () => {
	it("connects the daemon event transport with the Studio query client and returns cleanup", () => {
		const disconnect = vi.fn();
		const connect = vi.fn(() => disconnect);
		const factory = vi.fn(() => ({ connect }));
		const queryClient = new QueryClient();

		const stop = connectStudioEvents(queryClient, factory);
		expect(factory).toHaveBeenCalledWith(queryClient);
		expect(connect).toHaveBeenCalledOnce();

		stop();
		expect(disconnect).toHaveBeenCalledOnce();
	});
});
