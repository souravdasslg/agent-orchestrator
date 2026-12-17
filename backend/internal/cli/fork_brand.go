package cli

import (
	"fmt"
	"strings"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"

	"github.com/aoagents/agent-orchestrator/backend/internal/fork"
)

var preservedBrandConcepts = []string{
	"Orchestrator Cloud",
	"Orchestrator Browser Bridge",
	"Orchestrator account",
	"Orchestrator phone app",
	"legacy Agent Orchestrator",
	"Legacy Orchestrator",
	"Orchestrator.inc",
}

func brandHelpText(s string) string {
	if !strings.Contains(s, "Orchestrator") {
		return s
	}
	out := s
	for i, phrase := range preservedBrandConcepts {
		out = strings.ReplaceAll(out, phrase, fmt.Sprintf("\x00BHQ%d\x00", i))
	}
	out = strings.ReplaceAll(out, "an Orchestrator", "a "+fork.Name)
	out = strings.ReplaceAll(out, "An Orchestrator", "A "+fork.Name)
	out = strings.ReplaceAll(out, "Orchestrator", fork.Name)
	for i, phrase := range preservedBrandConcepts {
		out = strings.ReplaceAll(out, fmt.Sprintf("\x00BHQ%d\x00", i), phrase)
	}
	return out
}

func brandCommandTree(cmd *cobra.Command) {
	cmd.Short = brandHelpText(cmd.Short)
	cmd.Long = brandHelpText(cmd.Long)
	brandFlags := func(fs *pflag.FlagSet) {
		fs.VisitAll(func(f *pflag.Flag) {
			f.Usage = brandHelpText(f.Usage)
		})
	}
	brandFlags(cmd.Flags())
	brandFlags(cmd.PersistentFlags())
	for _, sub := range cmd.Commands() {
		brandCommandTree(sub)
	}
}
