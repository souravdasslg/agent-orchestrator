// Fork addition (Map): matches TypeScript apiClient.GET/POST/... calls to Go chi routes.
package rules

import (
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

// APIClientMatch links a TS/JS HTTP client call to a matched backend chi route.
type APIClientMatch struct {
	FromFile     string
	CallerSymbol string
	Method       string
	RawPath      string
	Route        ChiRoute
	Line         int
}

var clientHTTPMethods = map[string]string{
	"GET":     "GET",
	"POST":    "POST",
	"PUT":     "PUT",
	"PATCH":   "PATCH",
	"DELETE":  "DELETE",
	"HEAD":    "HEAD",
	"OPTIONS": "OPTIONS",
}

// MatchAPIClientCalls matches TS/JS apiClient.<METHOD>("/api/v1/...") calls to chi routes by path template.
func MatchAPIClientCalls(tsFiles []registry.ExtractedFile, routes []ChiRoute) []APIClientMatch {
	byKey := make(map[string]ChiRoute, len(routes))
	for _, r := range routes {
		if _, exists := byKey[r.NormalizedKey]; !exists {
			byKey[r.NormalizedKey] = r
		}
	}
	if len(byKey) == 0 {
		return nil
	}

	var matches []APIClientMatch
	for _, f := range tsFiles {
		if f.Language != "typescript" && f.Language != "tsx" && f.Language != "javascript" {
			continue
		}
		for _, c := range f.Calls {
			httpMethod, ok := clientHTTPMethods[c.CalleeName]
			if !ok {
				continue
			}
			if c.FirstArg == "" || !strings.HasPrefix(c.FirstArg, "/") {
				continue
			}
			if !looksLikeAPIClient(c.Qualifier) {
				continue
			}
			key := NormalizeRouteKey(httpMethod, c.FirstArg)
			if route, found := byKey[key]; found {
				matches = append(matches, APIClientMatch{
					FromFile:     f.Path,
					CallerSymbol: c.CallerSymbol,
					Method:       httpMethod,
					RawPath:      c.FirstArg,
					Route:        route,
					Line:         c.Line,
				})
			}
		}
	}
	return matches
}

func looksLikeAPIClient(qual string) bool {
	lower := strings.ToLower(qual)
	return strings.Contains(lower, "client") || strings.Contains(lower, "api") || strings.Contains(lower, "http")
}
