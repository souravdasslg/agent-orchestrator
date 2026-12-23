package access

// Fork addition (Specs): read-only spec routes for agents.
// Direct spec writes are desktop app-only; agents propose changes through spec_propose.

import "net/http"

func init() {
	catalog = append(catalog,
		onProject("specs.tree", LevelRead, http.MethodGet, "/specs"),
		onProject("specs.file", LevelRead, http.MethodGet, "/specs/file"),
		onProject("specs.history", LevelRead, http.MethodGet, "/specs/history"),
		onProject("specs.version", LevelRead, http.MethodGet, "/specs/version"),
		onProject("specs.diff", LevelRead, http.MethodGet, "/specs/diff"),
		onProject("specs.proposals.list", LevelRead, http.MethodGet, "/specs/proposals"),
		onSession("specs.session.list", LevelRead, http.MethodGet, "/specs"),
		onSession("specs.session.show", LevelRead, http.MethodGet, "/specs/{featureId}"),
		onSession("specs.propose", LevelOperate, http.MethodPost, "/specs/propose"),
	)
}
