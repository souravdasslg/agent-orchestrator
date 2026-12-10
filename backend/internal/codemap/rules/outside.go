// Fork addition (Map): data-driven outside-systems matcher from embedded catalogue JSON.
package rules

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

//go:embed outside_catalogue.json
var outsideCatalogueJSON []byte

// OutsideCatalogueEntry defines one external dependency/system category.
type OutsideCatalogueEntry struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Detail         string   `json:"detail"`
	ImportPrefixes []string `json:"importPrefixes,omitempty"`
	PathPrefixes   []string `json:"pathPrefixes,omitempty"`
}

// OutsideMatch records a detected connection from a source file/package to an outside system.
type OutsideMatch struct {
	OutsideID   string
	OutsideName string
	Detail      string
	FromFile    string
	FromPkg     string
	Line        int
	Evidence    string
}

// LoadOutsideCatalogue parses the embedded outside-systems catalogue.
func LoadOutsideCatalogue() ([]OutsideCatalogueEntry, error) {
	var entries []OutsideCatalogueEntry
	if err := json.Unmarshal(outsideCatalogueJSON, &entries); err != nil {
		return nil, fmt.Errorf("parse outside_catalogue.json: %w", err)
	}
	return entries, nil
}

// MatchOutsideSystems scans extracted files for imports and adapter paths matching the catalogue.
func MatchOutsideSystems(files []registry.ExtractedFile) []OutsideMatch {
	catalogue, err := LoadOutsideCatalogue()
	if err != nil {
		return nil
	}

	var matches []OutsideMatch
	seen := map[string]bool{}
	for _, f := range files {
		for _, entry := range catalogue {
			// Match by path prefix (e.g., internal/adapters/agent/..., internal/adapters/scm/github)
			for _, pp := range entry.PathPrefixes {
				if strings.Contains(f.Path, pp) || strings.HasPrefix(f.Package, pp) {
					key := entry.ID + "|" + f.Package
					if !seen[key] {
						seen[key] = true
						matches = append(matches, OutsideMatch{
							OutsideID:   entry.ID,
							OutsideName: entry.Name,
							Detail:      entry.Detail,
							FromFile:    f.Path,
							FromPkg:     f.Package,
							Line:        1,
							Evidence:    "adapter " + f.Package,
						})
					}
				}
			}
			// Match by import prefix
			for _, imp := range f.Imports {
				for _, ip := range entry.ImportPrefixes {
					if strings.HasPrefix(imp.RawPath, ip) {
						key := entry.ID + "|" + f.Path + "|" + imp.RawPath
						if !seen[key] {
							seen[key] = true
							matches = append(matches, OutsideMatch{
								OutsideID:   entry.ID,
								OutsideName: entry.Name,
								Detail:      entry.Detail,
								FromFile:    f.Path,
								FromPkg:     f.Package,
								Line:        imp.Line,
								Evidence:    "imports " + imp.RawPath,
							})
						}
					}
				}
			}
		}
	}
	return matches
}
