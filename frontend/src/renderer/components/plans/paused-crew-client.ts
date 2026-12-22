import type { CrewClient } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { CrewJob } from "../../types/crew";

/** A crew client whose one job is the one a sample plan belongs to; for tests. */
export async function pausedCrewClient(jobId: string, overrides: Partial<CrewJob> = {}): Promise<CrewClient> {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
	const [job] = await fake.listJobs("ao-demo");
	const paused = { ...job!, id: jobId, pausedAt: new Date().toISOString(), ...overrides };
	return { ...fake, jobs: { ...fake, listJobs: async () => [paused] } };
}
