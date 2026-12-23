package mcpserver

// Fork addition (Specs): ungated own-session MCP tools for reading specs and proposing changes.

import "net/http"

func init() {
	catalog = append(catalog,
		ownSession(routed(
			"spec_list",
			"List feature specs",
			"Lists the feature specs of this project: id, title, area, status, summary and number of rules. Read one with spec_show.",
			false, nil, nil,
			routeTool{method: http.MethodGet, path: "sessions/{sessionId}/specs"},
		)),
		ownSession(routed(
			"spec_show",
			"Read a feature spec",
			"Reads the current Markdown text of one feature spec. Specs live in Builder HQ; files under specs/ in the repository are out of date.",
			false,
			map[string]any{"featureId": stringProp("Feature id, e.g. F-12.")},
			[]string{"featureId"},
			routeTool{method: http.MethodGet, path: "sessions/{sessionId}/specs/{featureId}"},
		)),
		ownSession(routed(
			"spec_propose",
			"Propose a feature spec change",
			"Proposes a new feature spec or a new version of one. The user reviews the change; nothing is saved until they accept it. Read the current text with spec_show first.",
			true,
			map[string]any{
				"featureId": stringProp("Existing feature id (e.g. F-12) or 'new' for a new feature."),
				"area":      stringProp("Area the feature belongs to (for new features)."),
				"slug":      stringProp("Short name for the path (optional; defaults from title)."),
				"path":      stringProp("Optional canonical spec path."),
				"content":   stringProp("Full Markdown content of the proposed spec."),
				"summary":   stringProp("What changed, in a few words. Shown in the spec's history."),
				"reason":    stringProp("Why this spec change is proposed."),
				"planId":    stringProp("Optional plan id this proposal belongs to."),
			},
			[]string{"featureId", "content"},
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/specs/propose"},
		)),
	)

	toolOutputs["spec_list"] = object(map[string]any{
		"specs": listOf(object(map[string]any{
			"featureId": textOut,
			"title":     textOut,
			"area":      textOut,
			"status":    textOut,
			"summary":   textOut,
			"rules":     intOut,
		})),
	})
	toolOutputs["spec_show"] = object(map[string]any{
		"featureId": textOut,
		"version":   intOut,
		"content":   textOut,
	})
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
