package mcpserver

// Fork addition (Specs): the tools of a session that writes a project's specs. Such a session gets these and the
// tools for reading specs, and none of the others.

import (
	"net/http"
	"os"
	"slices"
)

// addSpecRunTools runs once the other tools are known, so that it can leave them out.
func addSpecRunTools() {
	if os.Getenv("AO_SPEC_WRITER") != "1" {
		return
	}
	catalog = slices.DeleteFunc(catalog, func(t catalogTool) bool { return t.name != "spec_list" && t.name != "spec_show" })
	text := stringProp
	catalog = append(catalog,
		ownSession(routed(
			"spec_outline",
			"List the features of the project",
			"Lists every feature you found, once. Returns your first feature and how to write it down.",
			true,
			map[string]any{
				"features": map[string]any{
					"type": "array", "description": "Every feature without a spec. Empty when there is nothing to describe.",
					"items": map[string]any{
						"type": "object", "required": []string{"title", "area"},
						"properties": map[string]any{
							"title": text("What a user would call it, at most 80 letters."),
							"area":  text("The part of the product it belongs to, in one or two words."),
							"files": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "The main files to read for it, at most 8, relative to the project."},
						},
					},
				},
			},
			[]string{"features"},
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/specs/run/outline"},
		)),
		ownSession(routed(
			"spec_write",
			"Write the exact rules of your feature",
			"Hands in your feature after you wrote its short version as a message. Returns your next feature.",
			true,
			map[string]any{
				"featureId": text("Your feature, e.g. F-12."),
				"why":       text("Why someone needs this feature, in one or two sentences. Leave it out if the code does not show it."),
				"rules": map[string]any{
					"type": "array", "description": "The exact rules: one for each rule line of your message, in the same order.",
					"items": map[string]any{
						"type": "object", "required": []string{"text"},
						"properties": map[string]any{
							"text":       text("The whole rule with its numbers, limits and conditions, without file names."),
							"exceptions": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Cases where it is different, each like \"When cancelled: sends nothing\"."},
							"gap":        text("What is visibly missing or broken, if anything."),
							"files":      map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "The code and tests that show it, relative to the project."},
						},
					},
				},
				"notInFeature": text("What people may expect here that it does not do."),
			},
			[]string{"featureId"},
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/specs/run/write"},
		)),
	)
	for _, name := range []string{"spec_outline", "spec_write"} {
		toolOutputs[name] = object(map[string]any{"done": boolOut, "next": textOut})
	}
}
