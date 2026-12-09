// Fork addition (Crew): connects the Studio pop-out window's QueryClient to the
// daemon SSE event transport so crew jobs, rooms, and seats refresh live.

import type { QueryClient } from "@tanstack/react-query";
import { createEventTransport, type EventTransport } from "../event-transport";

export type EventTransportFactory = (queryClient: QueryClient) => EventTransport;

export function connectStudioEvents(
	queryClient: QueryClient,
	factory: EventTransportFactory = createEventTransport,
): () => void {
	return factory(queryClient).connect();
}
