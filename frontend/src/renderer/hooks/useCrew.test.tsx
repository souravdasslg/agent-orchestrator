import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../lib/crew/crew-client";
import { createCrewFake } from "../lib/crew/crew-fake";
import {
	useApproveCrewPlan,
	useArchiveCrewJob,
	useCopyCrew,
	useCreateCrewJob,
	useCreateCrewMemory,
	useCrewAgentFiles,
	useCrewAvailable,
	useCrewJobs,
	useCrewJobsAvailable,
	useCrewMembers,
	useCrewMemory,
	useCrewProfile,
	useCrewRoom,
	useCrewRooms,
	useCrewStatus,
	useDeleteCrewMemory,
	usePostToCrewRoom,
	useRenameCrewJob,
	useSaveCrewProfile,
	useUpdateCrewMemory,
} from "./useCrew";

vi.mock("../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));
vi.mock("./useWorkspaceQuery", () => ({ workspaceQueryOptions: { queryKey: ["workspaces"], queryFn: () => Promise.resolve([{ id: "notes", name: "Notes" }]) } }));

const PROJECT = "notes";

/** withoutJobs is an engine like the daemon's today. */
function setup(withoutJobs = false) {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>
			<CrewClientContext.Provider value={withoutJobs ? { ...fake, jobs: undefined } : fake}>{children}</CrewClientContext.Provider>
		</QueryClientProvider>
	);
	return { fake, wrapper };
}

describe("crew hooks", () => {
	it("reads the project's crew", async () => {
		const { wrapper } = setup();
		const { result } = renderHook(() => useCrewMembers(PROJECT), { wrapper });
		await waitFor(() => expect(result.current.data?.map((member) => member.id)).toEqual(["captain", "designer", "builder", "qa", "reviewer", "pm"]));
	});

	it("refreshes the job list and the sidebar status once a job starts", async () => {
		const { wrapper } = setup();
		const { result } = renderHook(() => ({ jobs: useCrewJobs(PROJECT), status: useCrewStatus(PROJECT), create: useCreateCrewJob(PROJECT) }), { wrapper });
		await waitFor(() => expect(result.current.jobs.data).toEqual([]));
		await act(async () => {
			await result.current.create.mutateAsync("Dark mode for the editor");
		});
		await waitFor(() => expect(result.current.jobs.data).toHaveLength(1));
		await waitFor(() => expect(result.current.status.data?.openJobs).toBe(1));
	});

	it("shows the room's new messages after an approval and a post, and leaves the roster alone", async () => {
		const { fake, wrapper } = setup();
		const job = await fake.createJob(PROJECT, "Dark mode for the editor");
		fake.step(3);
		expect((await fake.listJobs(PROJECT))[0].phase).toBe("awaiting_approval");
		const rosterReads = vi.spyOn(fake, "listMembers");
		const { result } = renderHook(() => ({ members: useCrewMembers(PROJECT), room: useCrewRoom(job.id), approve: useApproveCrewPlan(), post: usePostToCrewRoom(job.id) }), { wrapper });
		await waitFor(() => expect(result.current.room.data).toBeDefined());
		await waitFor(() => expect(result.current.members.data).toBeDefined());
		const before = result.current.room.data?.length ?? 0;
		await act(async () => {
			await result.current.approve.mutateAsync(job.id);
			// A composer chip names QA by id; "@Builder" is typed.
			await result.current.post.mutateAsync({ text: "@Builder keep it small", mentions: ["qa"] });
		});
		await waitFor(() => expect(result.current.room.data?.length).toBeGreaterThan(before));
		expect(result.current.room.data?.map((message) => message.kind)).toContain("approval");
		expect(result.current.room.data?.at(-1)?.mentions).toEqual(["qa", "builder"]);
		expect(rosterReads).toHaveBeenCalledTimes(1);
	});

	it("reads several rooms by job, again only once a job reports a message its room lacks, and keeps the map while nothing changed", async () => {
		const { fake, wrapper } = setup();
		const first = await fake.createJob(PROJECT, "Dark mode for the editor");
		const second = await fake.createJob(PROJECT, "Export CSV");
		const reads = vi.spyOn(fake, "getRoom");
		const listed = await fake.listJobs(PROJECT);
		const { result, rerender } = renderHook(({ jobs }) => useCrewRooms(jobs), { wrapper, initialProps: { jobs: listed } });
		await waitFor(() => expect([...result.current.values()].every((room) => room !== undefined)).toBe(true));
		expect([...result.current.keys()]).toEqual(listed.map((job) => job.id));
		expect(result.current.get(first.id)?.at(-1)?.sequence).toBe(first.latestSequence);
		const loaded = result.current;
		const readsWhenLoaded = reads.mock.calls.length;
		// A newer list with nothing new: no reads past a poll's length, and the same map.
		rerender({ jobs: await fake.listJobs(PROJECT) });
		await new Promise((resolve) => setTimeout(resolve, 1_700));
		expect(reads).toHaveBeenCalledTimes(readsWhenLoaded);
		expect(result.current).toBe(loaded);
		// The first job reports a new message: its room alone is read again, at once.
		await fake.post(first.id, "keep it small");
		rerender({ jobs: await fake.listJobs(PROJECT) });
		await waitFor(() => expect(result.current.get(first.id)?.at(-1)?.text).toBe("keep it small"));
		expect(reads.mock.calls.slice(readsWhenLoaded).map(([jobId]) => jobId)).toEqual([first.id]);
		expect(result.current.get(second.id)).toBe(loaded.get(second.id));
	});

	it("shows a project's settings on any engine, and its jobs only on one that runs them", async () => {
		const gates = () => ({ settings: useCrewAvailable(PROJECT), jobs: useCrewJobsAvailable(PROJECT) });
		const withJobs = renderHook(gates, { wrapper: setup().wrapper });
		await waitFor(() => expect(withJobs.result.current).toEqual({ settings: true, jobs: true }));
		const withoutJobs = renderHook(gates, { wrapper: setup(true).wrapper });
		await waitFor(() => expect(withoutJobs.result.current).toEqual({ settings: true, jobs: false }));
	});

	it("reads .claude/agents only once the import list opens", async () => {
		const { fake, wrapper } = setup();
		const read = vi.spyOn(fake, "listAgentFiles");
		const { result, rerender } = renderHook(({ open }) => useCrewAgentFiles(PROJECT, open), { wrapper, initialProps: { open: false } });
		expect(read).not.toHaveBeenCalled();
		rerender({ open: true });
		await waitFor(() => expect(result.current.data?.map((file) => file.name)).toEqual(["Accessibility", "API designer", "Release notes"]));
	});

	it("reads and mutates crew profile, memory, and copy hooks", async () => {
		const { wrapper } = setup();
		const { result } = renderHook(
			() => ({
				profile: useCrewProfile(PROJECT),
				saveProfile: useSaveCrewProfile(PROJECT),
				memory: useCrewMemory(PROJECT, true),
				createMem: useCreateCrewMemory(PROJECT),
				updateMem: useUpdateCrewMemory(PROJECT),
				deleteMem: useDeleteCrewMemory(PROJECT),
				copy: useCopyCrew("other"),
			}),
			{ wrapper },
		);
		await waitFor(() => expect(result.current.profile.data).toBeDefined());
		await act(async () => {
			await result.current.saveProfile.mutateAsync({ instructions: "Use pnpm", context: [] });
		});
		await waitFor(() => expect(result.current.profile.data?.instructions).toBe("Use pnpm"));

		let noteId = "";
		await act(async () => {
			const created = await result.current.createMem.mutateAsync({ text: "Keep tests fast", pinned: true });
			noteId = created.id;
		});
		await waitFor(() => expect(result.current.memory.data?.some((n) => n.id === noteId)).toBe(true));

		await act(async () => {
			await result.current.updateMem.mutateAsync({ noteId, pinned: false });
		});
		await waitFor(() => expect(result.current.memory.data?.find((n) => n.id === noteId)?.pinned).toBe(false));

		await act(async () => {
			await result.current.deleteMem.mutateAsync(noteId);
		});
		await waitFor(() => expect(result.current.memory.data?.some((n) => n.id === noteId)).toBe(false));

		await act(async () => {
			const res = await result.current.copy.mutateAsync({ fromProjectId: PROJECT, parts: ["rules"] });
			expect(res.profile.instructions).toBe("Use pnpm");
		});
	});

	it("creates a job with mentions, renames it, and archives it once closed", async () => {
		const { fake, wrapper } = setup();
		const { result } = renderHook(
			() => ({
				jobs: useCrewJobs(PROJECT),
				create: useCreateCrewJob(PROJECT),
				rename: useRenameCrewJob(),
				archive: useArchiveCrewJob(),
			}),
			{ wrapper },
		);
		await waitFor(() => expect(result.current.jobs.data).toEqual([]));
		let jobId = "";
		await act(async () => {
			const created = await result.current.create.mutateAsync({ text: "Dark mode", mentions: ["qa"] });
			jobId = created.id;
		});
		await waitFor(() => expect(result.current.jobs.data?.[0]?.seats.some((s) => s.memberId === "qa")).toBe(true));

		await act(async () => {
			await result.current.rename.mutateAsync({ jobId, title: "Editor dark mode" });
		});
		await waitFor(() => expect(result.current.jobs.data?.[0]?.title).toBe("Editor dark mode"));

		fake.cancelJob(jobId);
		await act(async () => {
			await result.current.archive.mutateAsync({ jobId, archived: true });
		});
		await waitFor(() => expect(result.current.jobs.data?.[0]?.archivedAt).toBeTruthy());
	});
});
