// Fork addition (Map): registers all bundled codemap language packs.
package all

import (
	// Register allowed MIT/Apache language grammar and extractor packs via init().
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/dart"
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/kotlin"
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/swift"
	_ "github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/typescript"
)
