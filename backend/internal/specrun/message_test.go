package specrun

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

const sampleMessage = "Now I know enough.\n\n**F-12** Moving a booking\nPeople can move a **booking**\nuntil it starts.\n\n## Before it opens: only the start can move\n- Moving the start moves the end too.\n* R-7: `Undo` brings it back.\n  - for ten seconds\n\n**Limits**\n1. It stays inside opening hours.\n\nNow the exact rules.\n- not a rule\n"

func TestShortMessageHandsOnTheSameTextHoweverItIsCut(t *testing.T) {
	want := "People can move a booking until it starts.\nMoving the start moves the end too.\nUndo brings it back. for ten seconds\nIt stays inside opening hours."
	version := specs.ShortVersion{
		Summary: "People can move a booking until it starts.",
		Parts: []specs.ShortPart{
			{Heading: "Before it opens: only the start can move", Rules: []specs.ShortRule{
				{Text: "Moving the start moves the end too."},
				{ID: "R-7", Text: "Undo brings it back. for ten seconds"},
			}},
			{Heading: "Limits", Rules: []specs.ShortRule{{Text: "It stays inside opening hours."}}},
		},
	}
	for size := 1; size <= len(sampleMessage); size++ {
		started, text := 0, ""
		m := shortMessage{
			wants:   func(id string) bool { return id == "F-12" },
			started: func(string) { started++ },
			text:    func(piece string) { text += piece },
		}
		for at := 0; at < len(sampleMessage); at += size {
			m.feed(sampleMessage[at:min(at+size, len(sampleMessage))])
		}
		m.settle(sampleMessage)
		require.Equal(t, 1, started, "pieces of %d", size)
		require.Equal(t, want, text, "pieces of %d", size)
		require.Equal(t, version, withoutEmptyParts(m.version), "pieces of %d", size)
		require.Equal(t, 3, m.rules)
	}
	got, ok := readShort(sampleMessage, "F-12")
	require.True(t, ok)
	require.Equal(t, version, got)
	require.Equal(t, want, plainText(got))
	_, ok = readShort(sampleMessage, "F-1")
	require.False(t, ok)
}
