// Fork addition (Map): Kotlin grammar registration.
package kotlin

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/kotlin"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("kotlin", "kotlin.bin", kotlin.Language)
	registry.RegisterPack(registry.LanguagePack{
		Name:         "kotlin",
		DisplayName:  "Kotlin",
		Extensions:   []string{".kt", ".kts"},
		TestSuffixes: []string{"test.kt", "tests.kt", "spec.kt"},
		MarkerFile:   "gradlew",
		TestCommand:  "./gradlew test",
		NewExtractor: func(_ string, allPaths []string) registry.FileExtractor {
			resolver := NewResolver(allPaths)
			return registry.FileExtractorFunc(func(relPath string, src []byte) (registry.ExtractedFile, error) {
				return ExtractFile(relPath, src, resolver)
			})
		},
	})
}

// Language returns the Kotlin gotreesitter grammar.
func Language() *gotreesitter.Language { return kotlin.Language() }
