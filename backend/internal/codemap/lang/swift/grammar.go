// Fork addition (Map): Swift grammar registration.
package swift

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/swift"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("swift", "swift.bin", swift.Language)
	registry.RegisterPack(registry.LanguagePack{
		Name:         "swift",
		DisplayName:  "Swift",
		Extensions:   []string{".swift"},
		TestSuffixes: []string{"test.swift", "tests.swift", "spec.swift"},
		MarkerFile:   "Package.swift",
		TestCommand:  "swift test",
		NewExtractor: func(root string, _ []string) registry.FileExtractor {
			resolver := NewResolver(root)
			return registry.FileExtractorFunc(func(relPath string, src []byte) (registry.ExtractedFile, error) {
				return ExtractFile(relPath, src, resolver)
			})
		},
		PostExtractEdges: func(files []registry.ExtractedFile) []registry.IntraModuleEdge {
			raw := ResolveIntraModuleEdges(files)
			out := make([]registry.IntraModuleEdge, 0, len(raw))
			for _, e := range raw {
				out = append(out, registry.IntraModuleEdge{
					Language: "swift",
					FromFile: e.FromFile,
					ToFile:   e.ToFile,
					Line:     e.Line,
					Symbol:   e.Symbol,
				})
			}
			return out
		},
	})
}

// Language returns the Swift gotreesitter grammar.
func Language() *gotreesitter.Language { return swift.Language() }
