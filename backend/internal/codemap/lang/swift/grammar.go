// Fork addition (Map): Swift grammar registration.
package swift

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/swift"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("swift", "swift.bin", swift.Language)
	registry.RegisterExtensions("swift", ".swift")
}

// Language returns the Swift gotreesitter grammar.
func Language() *gotreesitter.Language { return swift.Language() }
