// Fork addition (Specs): system prompt section that tells agents which features have specs and when to look them up.
package sessionmanager

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const maxPromptFeatures = 40

type specTitleStore interface {
	ListSpecTitles(ctx context.Context, projectID domain.ProjectID) ([]string, error)
}

func (m *Manager) specsPrompt(ctx context.Context, projectID domain.ProjectID, chat bool) string {
	specs, ok := m.store.(specTitleStore)
	if !ok || projectID == "" {
		return ""
	}
	titles, err := specs.ListSpecTitles(ctx, projectID)
	if err != nil {
		return ""
	}
	find, read, exact, propose := "`spec_list` with the `files` you will touch", "`spec_show`", "`spec_show` with `rules`", "`spec_propose`"
	generate := "`spec_generate`"
	if !chat {
		find, read, exact, propose = "`ao spec list --file <path>` for the files you will touch", "`ao spec show <F-n>`", "`ao spec show <F-n> --rules R-3,R-7`", "`ao spec propose --feature <F-n|new> --file <spec.md>`"
		generate = "`ao spec generate`"
	}
	if len(titles) == 0 {
		return "## Feature specs\n\nThis project has no feature specs yet. When the user asks for specs of existing code, use " + generate + ". To write down one new feature, use " + propose + ". The user decides what is saved."
	}
	var b strings.Builder
	fmt.Fprintf(&b, `## Feature specs

Specs say what each feature of this project does, rule by rule. They live in Builder HQ. Files under %[1]s in the repository are out of date: do not read or edit those.

- Before you change how something behaves, call %[2]s. It returns the rules that name them. If none do, search by words.
- To learn how a feature works, read its short version with %[3]s before you search the code. Get the exact text of only the rules you need: %[4]s.
- Never break a rule by accident. When the task changes what a rule says, propose the new text with %[5]s as part of the work. The user decides.

`, "`specs/`", find, read, exact, propose)
	more := len(titles) - maxPromptFeatures
	if more > 0 {
		titles = titles[:maxPromptFeatures]
	}
	b.WriteString("Features: " + strings.Join(titles, "; "))
	if more > 0 {
		fmt.Fprintf(&b, "; and %d more", more)
	}
	b.WriteString(".")
	return b.String()
}
