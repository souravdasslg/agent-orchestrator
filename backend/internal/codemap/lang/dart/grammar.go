// Fork addition (Map): Dart grammar registration.
package dart

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/dart"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("dart", "dart.bin", dart.Language)
	registry.RegisterExtensions("dart", ".dart")
}

// Language returns the Dart gotreesitter grammar.
func Language() *gotreesitter.Language { return dart.Language() }
