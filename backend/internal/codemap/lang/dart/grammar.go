// Fork addition (Map): Dart grammar registration.
package dart

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/dart"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("dart", "dart.bin", dart.Language)
	registry.RegisterPack(registry.LanguagePack{
		Name:         "dart",
		DisplayName:  "Dart",
		Extensions:   []string{".dart"},
		TestSuffixes: []string{"_test.dart"},
		MarkerFile:   "pubspec.yaml",
		TestCommand:  "dart test",
		NewExtractor: func(root string, allPaths []string) registry.FileExtractor {
			resolver := NewResolver(root, allPaths)
			return registry.FileExtractorFunc(func(relPath string, src []byte) (registry.ExtractedFile, error) {
				return ExtractFile(relPath, src, resolver)
			})
		},
	})
}

// Language returns the Dart gotreesitter grammar.
func Language() *gotreesitter.Language { return dart.Language() }
