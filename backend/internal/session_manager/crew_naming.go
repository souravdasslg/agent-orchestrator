// Fork addition (Crew). Exposes upstream task naming prompt, timeout, and
// parser from task_naming.go so crew job naming reuses them without copying.
package sessionmanager

// CrewJobNamingSystemPrompt reuses upstream's task naming system prompt.
const CrewJobNamingSystemPrompt = taskNamingSystemPrompt

// CrewJobNamingTimeout reuses upstream's task naming timeout.
const CrewJobNamingTimeout = taskNamingTimeout

// ParseCrewJobTitle extracts and cleans the generated title using upstream's
// parseTaskName helper.
func ParseCrewJobTitle(raw string) string {
	return parseTaskName(raw, generatedTaskName{}).Title
}
