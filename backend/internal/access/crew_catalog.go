package access

// Fork addition (Crew): agent-callable crew job, room, task, seat, and PM
// record actions. Desktop/user-only actions (approve, cancel, replace, import,
// start, export) are deliberately excluded from the catalog.

import "net/http"

func init() {
	catalog = append(catalog,
		everyProject("crew.status", LevelRead, http.MethodGet, "/api/v1/crew/status"),
		onProject("crew.job.list", LevelRead, http.MethodGet, "/crew/jobs"),
		onProject("crew.job.create", LevelOperate, http.MethodPost, "/crew/jobs"),
		onProject("crew.job.get", LevelRead, http.MethodGet, "/crew/jobs/{jobId}"),
		onProject("crew.job.plan", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/plan"),
		onProject("crew.job.handoff", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/handoff"),
		onProject("crew.job.call", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/call"),
		onProject("crew.job.pr", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/pr"),
		onProject("crew.job.merge-splits", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/merge-splits"),
		onProject("crew.job.done", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/done"),
		onProject("crew.room.list", LevelRead, http.MethodGet, "/crew/jobs/{jobId}/room"),
		onProject("crew.room.post", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/room"),
		onProject("crew.task.upsert", LevelOperate, http.MethodPost, "/crew/jobs/{jobId}/tasks"),
		onProject("crew.record.list", LevelRead, http.MethodGet, "/crew/records"),
		onProject("crew.record.create", LevelOperate, http.MethodPost, "/crew/records"),
		onProject("crew.record.update", LevelOperate, http.MethodPatch, "/crew/records/{recordId}"),
		onSession("crew.seat.get", LevelRead, http.MethodGet, "/crew-seat"),
		onProject("crew.profile.get", LevelRead, http.MethodGet, "/crew/profile"),
		onProject("crew.memory.list", LevelRead, http.MethodGet, "/crew/memory"),
		onProject("crew.memory.create", LevelOperate, http.MethodPost, "/crew/memory"),
	)
}
