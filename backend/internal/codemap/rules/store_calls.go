// Fork addition (Map): rule matching Go store calls to generated sqlc query methods.
package rules

import (
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

// StoreQueryCall links a Go store method to a named sqlc query.
type StoreQueryCall struct {
	StorePkg    string
	StoreSymbol string
	QueryName   string
	FilePath    string
	Line        int
}

// ExtractStoreQueryCalls matches Go calls inside storage/store files against known sqlc query names.
func ExtractStoreQueryCalls(goFiles []registry.ExtractedFile, queries []SQLCQuery) []StoreQueryCall {
	querySet := make(map[string]bool, len(queries))
	for _, q := range queries {
		querySet[q.Name] = true
	}
	if len(querySet) == 0 {
		return nil
	}

	var out []StoreQueryCall
	for _, f := range goFiles {
		if f.Language != "go" {
			continue
		}
		if !isStoreFile(f.Path, f.Package) {
			continue
		}
		for _, c := range f.Calls {
			if !querySet[c.CalleeName] {
				continue
			}
			// Typically called via s.qr.X, s.qw.X, q.X, queries.X
			if !isQueryReceiver(c.Qualifier) {
				continue
			}
			out = append(out, StoreQueryCall{
				StorePkg:    f.Package,
				StoreSymbol: c.CallerSymbol,
				QueryName:   c.CalleeName,
				FilePath:    f.Path,
				Line:        c.Line,
			})
		}
	}
	return out
}

func isStoreFile(path, pkg string) bool {
	lower := strings.ToLower(path + " " + pkg)
	return strings.Contains(lower, "storage") || strings.Contains(lower, "store") || strings.Contains(lower, "/db/") || strings.Contains(lower, "repo")
}

func isQueryReceiver(qual string) bool {
	if qual == "" {
		return false
	}
	last := qual
	if idx := strings.LastIndex(qual, "."); idx >= 0 {
		last = qual[idx+1:]
	}
	switch strings.ToLower(last) {
	case "q", "qr", "qw", "queries", "query", "txq", "gen":
		return true
	}
	return strings.Contains(strings.ToLower(qual), "quer")
}
