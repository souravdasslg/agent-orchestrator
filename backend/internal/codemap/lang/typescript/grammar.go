// Fork addition (Map): TypeScript, TSX, and JavaScript grammar registration.
package typescript

import (
	"github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/javascript"
	"github.com/odvcencio/gotreesitter/grammars/tsx"
	"github.com/odvcencio/gotreesitter/grammars/typescript"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func init() {
	registry.RegisterGrammar("typescript", "typescript.bin", typescript.Language)
	registry.RegisterGrammar("tsx", "tsx.bin", tsx.Language)
	registry.RegisterGrammar("javascript", "javascript.bin", javascript.Language)
	registry.RegisterExtensions("typescript", ".ts", ".mts", ".cts")
	registry.RegisterExtensions("tsx", ".tsx", ".jsx")
	registry.RegisterExtensions("javascript", ".js", ".mjs", ".cjs")
}

// LanguageTS returns the TypeScript gotreesitter grammar.
func LanguageTS() *gotreesitter.Language { return typescript.Language() }

// LanguageTSX returns the TSX gotreesitter grammar.
func LanguageTSX() *gotreesitter.Language { return tsx.Language() }

// LanguageJS returns the JavaScript gotreesitter grammar.
func LanguageJS() *gotreesitter.Language { return javascript.Language() }
