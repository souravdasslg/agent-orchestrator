// Fork addition (Crew/Plans): dependency-free preview pub/sub connecting crew plan approvals
// to the sample Plans engine without globalThis reach-ins or Vite-only imports.

const listeners = new Set<(jobId: string) => void>();

export function onPreviewCrewPlanApproved(listener: (jobId: string) => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function notifyPreviewCrewPlanApproved(jobId: string): void {
	for (const listener of listeners) {
		listener(jobId);
	}
}
