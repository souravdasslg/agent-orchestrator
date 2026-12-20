package access

// Fork addition (Plans): agent-callable structured plan actions.
// Desktop app-only actions (approve, decide, send-back) are excluded.

import "net/http"

func init() {
	catalog = append(catalog,
		onSession("plan.propose", LevelOperate, http.MethodPost, "/plan"),
		onSession("plan.step.update", LevelOperate, http.MethodPost, "/plan/steps/{stepId}"),
		onSession("plan.check.get", LevelRead, http.MethodGet, "/plan/checks/{checkId}"),
		onSession("plan.check.run", LevelOperate, http.MethodPost, "/plan/checks/{checkId}/runs"),
		onSession("plan.check.claim", LevelOperate, http.MethodPost, "/plan/checks/{checkId}"),
		onSession("plan.review.submit", LevelOperate, http.MethodPost, "/plan/review"),
	)
}
