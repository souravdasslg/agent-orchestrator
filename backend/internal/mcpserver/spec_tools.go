package mcpserver

// Fork addition (Specs): ungated own-session MCP tool for proposing spec changes.

import "net/http"

func init() {
	catalog = append(catalog,
		ownSession(routed(
			"spec_propose",
			"Propose a feature spec change",
			"Proposes creating or updating a feature spec file in specs/. Builder HQ reviews and commits accepted proposals.",
			true,
			map[string]any{
				"featureId": stringProp("Existing feature id (e.g. F-12) or 'new' for a new feature."),
				"area":      stringProp("Area folder under specs/features/ (for new features)."),
				"slug":      stringProp("File slug without .md (optional; defaults from title)."),
				"path":      stringProp("Optional canonical spec path."),
				"content":   stringProp("Full Markdown content of the proposed spec file."),
				"summary":   stringProp("Short commit summary for the proposal."),
				"reason":    stringProp("Why this spec change is proposed."),
				"planId":    stringProp("Optional plan id this proposal belongs to."),
			},
			[]string{"featureId", "content"},
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/specs/propose"},
		)),
	)

	toolOutputs["spec_propose"] = object(map[string]any{
		"proposal": object(map[string]any{
			"id":        textOut,
			"featureId": textOut,
			"relPath":   textOut,
			"kind":      textOut,
			"state":     textOut,
		}),
	})
}
