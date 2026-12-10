// Fork addition (Map): Kotlin grammar registration.
package kotlin

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/kotlin"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("kotlin", "kotlin.bin", kotlin.Language)
	registry.RegisterExtensions("kotlin", ".kt", ".kts")
}

// Language returns the Kotlin gotreesitter grammar.
func Language() *gotreesitter.Language { return kotlin.Language() }
