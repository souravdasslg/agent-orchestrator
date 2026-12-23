package specs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

type shortFixture struct {
	Name    string      `json:"name"`
	Content string      `json:"content"`
	Summary string      `json:"summary"`
	Parts   []ShortPart `json:"parts"`
}

// The app reads the same fixtures in spec-view.test.ts, so both show a spec's short version alike.
func TestShortVersionSharedFixtures(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "short.json"))
	require.NoError(t, err)
	var fixtures []shortFixture
	require.NoError(t, json.Unmarshal(raw, &fixtures))
	for _, f := range fixtures {
		t.Run(f.Name, func(t *testing.T) {
			doc, err := Parse(f.Content)
			require.NoError(t, err)
			short := doc.Short()
			require.Equal(t, f.Summary, short.Summary)
			require.Equal(t, f.Parts, short.Parts)
		})
	}
}

func TestWithShortKeepsEveryOtherWord(t *testing.T) {
	const body = "\n## Why\n\nIt saves   time.\n\n```\n## Outline\nnot a heading\n```\n\n## Requirements\n- R-1 First  rule,\n  - Except: on Sundays\n- R-2 Second rule.\n\n## Flow\n\nleft as it is\n"
	const head = "---\nid: F-1\ntitle: \"A: b\"\nstatus: shipped\n---\n"
	short := ShortVersion{Summary: "Does a thing.", Parts: []ShortPart{
		{Heading: "Later", Rules: []ShortRule{{ID: "R-1", Text: "First."}}},
		{Rules: []ShortRule{{ID: "R-2", Text: "Second."}}},
	}}

	added, err := WithShort(head+body, short)
	require.NoError(t, err)
	layer := short
	layer.Parts = []ShortPart{short.Parts[1], short.Parts[0]}
	require.Equal(t, head+"\n"+layer.markdown()+"\n"+strings.TrimPrefix(body, "\n"), added)

	replaced, err := WithShort(added, short)
	require.NoError(t, err)
	require.Equal(t, added, replaced)

	doc, err := Parse(added)
	require.NoError(t, err)
	require.Equal(t, layer.Parts, doc.Short().Parts)

	for name, parts := range map[string][]ShortPart{
		"a rule is missing":     {{Rules: []ShortRule{{ID: "R-1", Text: "x"}}}},
		"a rule is there twice": {{Rules: []ShortRule{{ID: "R-1", Text: "x"}, {ID: "R-1", Text: "x"}, {ID: "R-2", Text: "x"}}}},
		"a rule is made up":     {{Rules: []ShortRule{{ID: "R-1", Text: "x"}, {ID: "R-2", Text: "x"}, {ID: "R-3", Text: "x"}}}},
	} {
		_, err := WithShort(head+body, ShortVersion{Summary: "s", Parts: parts})
		require.Error(t, err, name)
	}
}
