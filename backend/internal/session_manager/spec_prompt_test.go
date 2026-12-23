// Fork addition (Specs): agents hear about a project's specs only when it has some.
package sessionmanager

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

type titleStore struct {
	Store
	titles []string
}

func (s titleStore) ListSpecTitles(context.Context, domain.ProjectID) ([]string, error) {
	return s.titles, nil
}

func TestSpecsPromptNamesTheFeatures(t *testing.T) {
	prompt := func(chat bool, titles ...string) string {
		return (&Manager{store: titleStore{titles: titles}}).specsPrompt(context.Background(), "p", chat)
	}
	chat := prompt(true, "F-1 Wall", "F-2 Sharing")
	for _, want := range []string{"Features: F-1 Wall; F-2 Sharing.", "`spec_list` with the `files`", "`spec_propose`"} {
		if !strings.Contains(chat, want) {
			t.Errorf("chat prompt misses %q:\n%s", want, chat)
		}
	}
	if terminal := prompt(false, "F-1 Wall"); !strings.Contains(terminal, "ao spec list --file") || strings.Contains(terminal, "spec_list") {
		t.Errorf("terminal prompt must name commands, not tools:\n%s", terminal)
	}
	if none := prompt(true); !strings.Contains(none, "no feature specs yet") || strings.Contains(none, "Features:") {
		t.Errorf("prompt for a project without specs:\n%s", none)
	}
	many := make([]string, maxPromptFeatures+3)
	for i := range many {
		many[i] = fmt.Sprintf("F-%d x", i+1)
	}
	if long := prompt(true, many...); !strings.Contains(long, "; and 3 more.") || strings.Contains(long, "F-41 ") {
		t.Errorf("a long list must be cut:\n%s", long)
	}
}
