// Fork addition (Specs): the project's run of spec-writing agents, live.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { applySpecRunEvent, EMPTY_SPEC_RUN, type SpecRunEvent, type SpecRunState } from "./spec-run";
import { isClosed, type SpecRunsClient } from "./spec-run-client";
import { invalidateSpecs, SPECS_QUERY_ROOT, useSpecsClient } from "./specs-client";
import type { CurrentSpecRun, SpecRunInfo, StartSpecRunRequest } from "./specs-types";

interface Followed {
	runId: string;
	state: SpecRunState;
}

/** The project's open run as it goes on, or null with what a new one would look like. */
export function useSpecRun(projectId: string) {
	const { runs } = useSpecsClient();
	const queryClient = useQueryClient();
	const [followed, setFollowed] = useState<Followed | null>(null);
	const queryKey = [...SPECS_QUERY_ROOT, projectId, "run"];
	const query = useQuery({ queryKey, queryFn: ({ signal }) => runs.current(projectId, signal), staleTime: 10_000 });
	const info = query.data?.run ?? null;
	const runId = info?.id;

	useEffect(() => {
		if (!runId) return;
		let lost = false;
		const add = (events: readonly SpecRunEvent[]) =>
			setFollowed((prev) => ({ runId, state: events.reduce(applySpecRunEvent, prev?.runId === runId ? prev.state : EMPTY_SPEC_RUN) }));
		return runs.follow(
			projectId,
			runId,
			(message) => {
				if (isClosed(message.state)) {
					invalidateSpecs(queryClient, projectId);
					return;
				}
				add(lost ? [{ at: Date.now(), type: "connection", lost: false }, ...message.events] : message.events);
				lost = false;
			},
			() => {
				if (lost) return;
				lost = true;
				add([{ at: Date.now(), type: "connection", lost: true }]);
			},
		);
	}, [runs, projectId, runId, queryClient]);

	const changed = (run: SpecRunInfo) => {
		if (isClosed(run.state)) {
			queryClient.setQueryData<CurrentSpecRun>(queryKey, {});
			invalidateSpecs(queryClient, projectId);
		} else queryClient.setQueryData<CurrentSpecRun>(queryKey, { run });
	};
	const change = useMutation({ mutationFn: (what: (client: SpecRunsClient) => Promise<SpecRunInfo>) => what(runs), onSuccess: changed });

	const state = followed && followed.runId === runId ? followed.state : null;
	/** With features already found, another go continues the run; without, it starts over. */
	const goesOn = Boolean(state?.features.length);

	return {
		info,
		/** Null until everything so far is known, so that old text does not play again. */
		state,
		goesOn,
		offer: query.data?.offer ?? null,
		loading: query.isPending || (Boolean(runId) && followed?.runId !== runId),
		busy: change.isPending,
		error: change.error,
		start: (input: StartSpecRunRequest) => change.mutate((c) => c.start(projectId, input)),
		again: () =>
			info &&
			change.mutate(async (c) => {
				if (goesOn) return c.goOn(projectId, info.id);
				await c.discard(projectId, info.id);
				return c.start(projectId, { kind: info.kind });
			}),
		stop: () => runId && change.mutate((c) => c.stop(projectId, runId)),
		keep: (featureIds: string[]) => runId && change.mutate((c) => c.keep(projectId, runId, featureIds)),
		discard: () => runId && change.mutate((c) => c.discard(projectId, runId)),
	};
}
