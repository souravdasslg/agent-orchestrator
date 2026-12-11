// Fork addition (Map): registers all bundled gotreesitter grammars via lang/all.
package codemap

import (
	"github.com/odvcencio/gotreesitter"

	// Register allowed MIT/Apache language packs via init().
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/all"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

// GrammarLanguage returns the registered gotreesitter language by name.
func GrammarLanguage(name string) *gotreesitter.Language {
	return registry.Language(name)
}

// RegisteredGrammars returns the registered grammar names and their blob filenames.
func RegisteredGrammars() map[string]string {
	return registry.RegisteredGrammars()
}
