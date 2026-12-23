package mcpserver

// Fork addition (Plans): ungated own-session MCP tools for structured plans.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

func init() {
	catalog = append(catalog,
		ownSession(routed(
			"plan_propose",
			"Propose a structured plan",
			"Proposes or revises a structured plan with features, steps, dependencies, requirements, and checks.",
			true,
			map[string]any{
				"jobId":    stringProp("Crew job id when proposing a crew plan."),
				"title":    stringProp("Short plan title."),
				"why":      stringProp("Why this plan is needed."),
				"features": map[string]any{"type": "array", "description": "Features added or changed by this plan."},
				"steps":    map[string]any{"type": "array", "description": "Ordered steps with id, title, owner, needs, requirements, and checks."},
				"checks":   map[string]any{"type": "array", "description": "Optional flat list of checks referencing stepId."},
			},
			[]string{"title", "features", "steps"},
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/plan"},
		)),
		ownSession(catalogTool{
			name:  "plan_step",
			title: "Update a plan step",
			desc:  "Marks a structured plan step as started or ran. Starting one returns the exact text of the rules it delivers.",
			act:   true,
			props: map[string]any{
				"stepId": stringProp("Step id from the plan."),
				"action": enumProp("Step transition.", "start", "ran"),
				"note":   stringProp("Short status note."),
			},
			required: []string{"stepId", "action"},
			call:     callPlanStep,
		}),
		ownSession(catalogTool{
			name:  "plan_check",
			title: "Report a plan check",
			desc:  "Reports that a check's proof ran so Builder HQ can verify evidence against it.",
			act:   true,
			props: map[string]any{
				"checkId": stringProp("Check id from the plan."),
				"value":   stringProp("Optional measured value, such as '1.4 s'."),
			},
			required: []string{"checkId"},
			call:     callPlanCheck,
		}),
		ownSession(routed(
			"plan_review",
			"Submit plan compliance review",
			"Submits the read-only reviewer verdict comparing the implementation against the approved plan.",
			true,
			map[string]any{
				"planId":  stringProp("Plan id being reviewed."),
				"verdict": enumProp("Whether the implementation matches the approved plan.", "matches", "differs"),
				"summary": stringProp("Short review summary."),
				"notes":   map[string]any{"type": "array", "description": "Optional list of notes ({kind: missing|extra|changed, text, stepId?})."},
			},
			[]string{"verdict"},
			routeTool{method: http.MethodPost, path: "sessions/{sessionId}/plan/review"},
		)),
	)

	planOut := object(map[string]any{
		"plan": object(map[string]any{
			"id":       textOut,
			"title":    textOut,
			"state":    textOut,
			"revision": intOut,
			"rules":    listOf(object(map[string]any{"ref": textOut, "text": textOut})),
		}),
	})
	checkOut := object(map[string]any{
		"check": object(map[string]any{
			"id":     textOut,
			"stepId": textOut,
			"state":  textOut,
		}),
	})
	toolOutputs["plan_propose"] = planOut
	toolOutputs["plan_step"] = planOut
	toolOutputs["plan_check"] = checkOut
	toolOutputs["plan_review"] = object(map[string]any{
		"review": object(map[string]any{
			"id":      textOut,
			"planId":  textOut,
			"status":  textOut,
			"verdict": textOut,
		}),
	})
}

func callPlanStep(ctx context.Context, s *server, args map[string]any) (any, error) {
	sid := callerSession()
	if sid == "" {
		return nil, fmt.Errorf("AO_SESSION_ID is required")
	}
	stepID, _ := args["stepId"].(string)
	stepID = strings.TrimSpace(stepID)
	if stepID == "" {
		return nil, fmt.Errorf("stepId is required")
	}
	body := map[string]any{"action": args["action"]}
	if note, ok := args["note"].(string); ok && note != "" {
		body["note"] = note
	}
	path := "sessions/" + url.PathEscape(sid) + "/plan/steps/" + url.PathEscape(stepID)
	var out json.RawMessage
	if err := s.daemon.DoJSON(ctx, http.MethodPost, path, body, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func callPlanCheck(ctx context.Context, s *server, args map[string]any) (any, error) {
	sid := callerSession()
	if sid == "" {
		return nil, fmt.Errorf("AO_SESSION_ID is required")
	}
	checkID, _ := args["checkId"].(string)
	checkID = strings.TrimSpace(checkID)
	if checkID == "" {
		return nil, fmt.Errorf("checkId is required")
	}
	body := map[string]any{}
	if value, ok := args["value"].(string); ok && value != "" {
		body["value"] = value
	}
	path := "sessions/" + url.PathEscape(sid) + "/plan/checks/" + url.PathEscape(checkID)
	var out json.RawMessage
	if err := s.daemon.DoJSON(ctx, http.MethodPost, path, body, &out); err != nil {
		return nil, err
	}
	return out, nil
}
