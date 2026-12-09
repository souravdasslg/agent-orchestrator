// Fork addition (Crew). Backend port of frontend/src/renderer/lib/crew/crew-match.ts:
// matches a job request's links and words against each crew member's `callWhen`
// hints so the daemon pre-selects the exact same members the start screen previews.
package domain

import (
	"regexp"
	"strings"
	"sync"
)

var crewWordHintCache sync.Map

func cachedCrewWordPattern(hint string) *regexp.Regexp {
	if cached, ok := crewWordHintCache.Load(hint); ok {
		if re, ok := cached.(*regexp.Regexp); ok {
			return re
		}
	}
	compiled := regexp.MustCompile(`(^|[^a-z0-9])` + regexp.QuoteMeta(hint) + `(s|es|ed|ing)?([^a-z0-9]|$)`)
	actual, _ := crewWordHintCache.LoadOrStore(hint, compiled)
	if re, ok := actual.(*regexp.Regexp); ok {
		return re
	}
	return compiled
}

// CrewCall is one roster member pre-selected by a request's text or links.
type CrewCall struct {
	Member CrewMember
	Hint   string
	Link   *CrewLink
}

// CrewCallsFor returns the members whose `callWhen` hints appear in text, in
// roster order, each with the first hint that matched. The Captain is omitted
// because it leads every job. A hint matches a whole word with optional
// -s/-es/-ed/-ing inflection, or anywhere when it contains a dot (a domain).
func CrewCallsFor(text string, members []CrewMember) []CrewCall {
	haystack := strings.ToLower(text)
	links := ExtractCrewLinks(text)
	var out []CrewCall
	for _, member := range members {
		if member.Role == CrewRoleCaptain {
			continue
		}
		matchedHint := ""
		for _, item := range member.CallWhen {
			if crewHintMatches(haystack, item) {
				matchedHint = item
				break
			}
		}
		if matchedHint == "" {
			continue
		}
		domainHint := strings.ToLower(strings.TrimSpace(matchedHint))
		var matchedLink *CrewLink
		if strings.Contains(domainHint, ".") {
			for i := range links {
				if strings.Contains(strings.ToLower(links[i].URL), domainHint) {
					l := links[i]
					matchedLink = &l
					break
				}
			}
		}
		out = append(out, CrewCall{Member: member, Hint: matchedHint, Link: matchedLink})
	}
	return out
}

func crewHintMatches(haystack, rawHint string) bool {
	hint := strings.ToLower(strings.TrimSpace(rawHint))
	if hint == "" {
		return false
	}
	if strings.Contains(hint, ".") {
		return strings.Contains(haystack, hint)
	}
	return cachedCrewWordPattern(hint).MatchString(haystack)
}
