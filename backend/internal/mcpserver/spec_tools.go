package mcpserver

// Fork addition (Specs): ungated own-session MCP tools for reading specs and proposing changes.

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

// featureRoute fills in the feature id and sends lists as lines, which the shared route call does not do.
func featureRoute(t catalogTool) catalogTool {
	route := *t.route
	t.call = func(ctx context.Context, s *server, args map[string]any) (any, error) {
		r := route
		if id, ok := args["featureId"].(string); ok {
			r.path = strings.ReplaceAll(r.path, "{featureId}", url.PathEscape(strings.TrimSpace(id)))
			delete(args, "featureId")
		}
		for name, value := range args {
			if list, ok := value.([]any); ok {
				lines := make([]string, 0, len(list))
				for _, item := range list {
					lines = append(lines, fmt.Sprint(item))
				}
				args[name] = strings.Join(lines, "\n")
			}
		}
		return r.call(ctx, s, args)
	}
	return t
}

func textList(desc string) map[string]any {
	return map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": desc}
}

func init() {
	catalog = append(catalog,
		ownSession(featureRoute(routed(
			"spec_list",
			"List or search feature specs",
			"Lists this project's features, or finds the rules about some words or files, each rule in one sentence. Before you change code, call it with the files you will touch.",
			false,
			map[string]any{
				"query": stringProp("Words to look for, e.g. \"cancel booking\"."),
				"files": textList("Files or folders, e.g. [\"lib/booking.dart\", \"lib/search/\"]."),
			},
			nil,
			routeTool{method: http.MethodGet, path: "sessions/{sessionId}/specs", query: []string{"query", "files"}},
		))),
		ownSession(featureRoute(routed(
			"spec_show",
			"Read a feature spec",
			"Reads a feature spec. By default it returns the short version: what the feature does and every rule in one sentence. Pass rules for their exact text, or full for the whole Markdown, which you need before spec_propose.",
			false,
			map[string]any{
				"featureId": stringProp("Feature id, e.g. F-12."),
				"rules":     textList("Rule ids, e.g. [\"R-3\", \"R-7\"]."),
				"full":      map[string]any{"type": "boolean", "description": "The whole text."},
			},
			[]string{"featureId"},
			routeTool{method: http.MethodGet, path: "sessions/{sessionId}/specs/{featureId}", query: []string{"rules", "full"}},
		))),
		ownSession(routed(
			"spec_propose",
			"Propose a feature spec change",
			"Proposes a new feature spec or a new version of one. The user reviews the change; nothing is saved until they accept it. A newer proposal for the same feature replaces your earlier one, so send all your changes to it together. Read the current text with spec_show and full first.",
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
		routed(
			"spec_generate",
			"Write specs from the code",
			"Starts read-only agents that write feature specs from this project's code. Use it only when the user asks for specs. It returns at once; the user watches the run in the Specs tab and decides there what is saved.",
			true,
			map[string]any{
				"kind":   enumProp("write describes features without a spec; readable adds a short version to specs that lack one. Defaults to write.", "write", "readable"),
				"agents": intProp("Most agents at once. Leave it out to fit the project's size.", 1, 3),
			},
			nil,
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/specs/generate"},
		),
	)

	toolOutputs["spec_generate"] = object(map[string]any{
		"run": object(map[string]any{"id": textOut, "state": textOut, "filesFound": intOut}),
	})
	toolOutputs["spec_list"] = object(map[string]any{
		"specs": listOf(object(map[string]any{
			"featureId": textOut,
			"title":     textOut,
			"area":      textOut,
			"status":    textOut,
			"summary":   textOut,
			"rules":     intOut,
			"matches":   listOf(object(map[string]any{"id": textOut, "text": textOut})),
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
	addSpecRunTools()
}
