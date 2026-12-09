// Fork addition (Crew). Shared predicate for detecting when two live AO
// sessions in the same project share one worktree path, reused by chat
// rollback, usage continuation attribution, and cloud session move guards.
package domain

import (
	"path/filepath"
	"strings"
)

// WorkspaceSharedByOtherLiveSession reports whether any non-terminated session
// in sessions (other than selfID) uses the same cleaned WorkspacePath.
func WorkspaceSharedByOtherLiveSession(sessions []SessionRecord, selfID SessionID, workspacePath string) bool {
	ws := strings.TrimSpace(workspacePath)
	if ws == "" {
		return false
	}
	want := filepath.Clean(ws)
	for _, peer := range sessions {
		if peer.ID == selfID || peer.IsTerminated || strings.TrimSpace(peer.Metadata.WorkspacePath) == "" {
			continue
		}
		if filepath.Clean(peer.Metadata.WorkspacePath) == want {
			return true
		}
	}
	return false
}
