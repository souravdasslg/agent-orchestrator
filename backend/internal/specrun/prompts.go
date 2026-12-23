package specrun

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

const readOnlyRules = `This is a read-only job. You cannot edit files, run commands, commit, or open a pull request, and you must not try. Use only your tools for reading and searching files, and the ` + "`spec_*`" + ` tools of the ` + "`ao`" + ` server. Never ask the user anything: where something is unclear, say what the code does. The user watches live what you read and write, so do not announce steps or sum up at the end.`

func outlinePrompt(existing []string) string {
	var b strings.Builder
	b.WriteString("You write the feature specs of this project from its code.\n\n" + readOnlyRules + `

First find the features.
- A feature is something a person who uses the product can do or notice. Name it in their words: "Moving a booking", not "BookingController". Leave out plumbing nobody notices.
- Start at the ways in: screens, routes, commands, API handlers, jobs. Read enough to know what there is. You read each feature closely later.
- A feature that spans server and app is one feature. Most projects have 5 to 25 features in 2 to 8 areas.
`)
	if len(existing) > 0 {
		b.WriteString("- These features have a spec already. Leave them out: " + strings.Join(existing, "; ") + ".\n")
	}
	b.WriteString("\nThen call `spec_outline` once with all of them, each with the main files to read for it. If there is nothing to describe, call it with an empty list. Its answer gives you your first feature and says how to write it down.")
	return b.String()
}

func joinPrompt(assignment string) string {
	return "You help write the feature specs of this project from its code. Other agents write the other features.\n\n" + readOnlyRules + "\n\n" + assignment
}

func readablePrompt(assignment string) string {
	return "You make the feature specs of this project easy to read. They are right, but long and dense.\n\n" + readOnlyRules + "\n\n" + assignment
}

func writeAssignment(f *feature) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Your feature: %s %s (area: %s)\n", f.FeatureID, f.Title, f.Area)
	if len(f.Hints) > 0 {
		b.WriteString("Start with: " + strings.Join(f.Hints, ", ") + "\n")
	}
	fmt.Fprintf(&b, `
1. Read the code of this feature and its tests, until you know what it does, including its limits and exceptions.

2. Write a message in exactly this form, with nothing before or after it:

%[1]s
<What it does for the person using it, in one or two short sentences.>

## <A step or a topic, with a short caption after a colon if that helps>
- <One rule in one plain sentence of at most 20 words.>
- <Another rule.>

- 3 to 15 rules, one line each, no bullets inside bullets. Each rule can be checked by using the product.
- Everyday words. No file names, code names or symbols.
- When the feature goes through steps, use one heading per step in order, like "## Before it opens: only the start can move". Otherwise use one to four topics. Never more than six headings.

3. Call `+"`spec_write`"+` with featureId %[1]s and the exact rules: one for each rule line of your message, in the same order. The exact rule has the numbers, limits and conditions. Put exceptions, what is visibly missing or broken (gap), and the files that show it in their own fields. The answer gives you your next feature.`, f.FeatureID)
	return b.String()
}

func readableAssignment(f *feature) string {
	return fmt.Sprintf(`Your spec: %[1]s %[2]s. Write a short version that is shown above it. The rules stay word for word as they are; you do not change them.

1. Write a message in exactly this form, with nothing before or after it:

%[1]s
<What it does for the person using it, in one or two short sentences.>

## <A step or a topic, with a short caption after a colon if that helps>
- R-4 <What this rule says, in one plain sentence of at most 20 words.>
- R-1 <Another rule.>

- Every rule of the spec exactly once, with its number. Put them in the order that reads best, not in the order of the numbers.
- Say what the rule says and nothing it does not. Leave out exceptions, known gaps, file names and code names.
- When the feature goes through steps, use one heading per step in order. Otherwise use a few topics. Never more than six headings. No bullets inside bullets.

2. Call `+"`spec_write`"+` with only featureId %[1]s. The answer gives you your next spec.

This is the spec, without its lists of files:

%[3]s`, f.FeatureID, f.Title, textToRead(f.Content))
}

var fileList = regexp.MustCompile("(?:^|\\s)(?:`[^`\\s]*[/.][^`\\s]*`(?:,\\s*|\\s+)?)+\\.?\\s*$")

// textToRead is a spec with only what its short version is made of. The largest specs do not fit a tool's answer otherwise.
func textToRead(content string) string {
	doc, err := specs.Parse(content)
	if err != nil {
		return content
	}
	var b strings.Builder
	if doc.Why != "" {
		b.WriteString("Why: " + doc.Why + "\n\n")
	}
	for _, r := range doc.Requirements {
		b.WriteString("- " + r.ID + " " + strings.TrimSpace(fileList.ReplaceAllString(r.Text, "")) + "\n")
	}
	if doc.NotInFeature != "" {
		b.WriteString("\nNot in this feature: " + doc.NotInFeature + "\n")
	}
	return b.String()
}

const (
	stopText = "The run has ended. Stop here."
	doneText = "Every feature is taken. You are done: stop here, without a summary."
)

func existingFeatures(list []specs.CurrentSpec) []string {
	out := make([]string, 0, len(list))
	for _, s := range list {
		out = append(out, s.FeatureID+" "+s.Doc.Title)
	}
	return out
}
