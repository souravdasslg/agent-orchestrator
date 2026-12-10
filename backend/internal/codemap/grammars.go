// Fork addition (Map): registers the six allowed gotreesitter grammars.
package codemap

import (
	"github.com/odvcencio/gotreesitter"

	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/dart"
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/kotlin"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/swift"
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/typescript"
)

// GrammarLanguage returns the registered gotreesitter language by name.
func GrammarLanguage(name string) *gotreesitter.Language {
	return registry.Language(name)
}

// RegisteredGrammars returns the registered grammar names and their blob filenames.
func RegisteredGrammars() map[string]string {
	return registry.RegisteredGrammars()
}
