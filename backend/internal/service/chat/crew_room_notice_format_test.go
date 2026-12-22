package chat

import (
	"encoding/json"
	"os"
	"testing"
)

func TestRoomNoticeFormatIsTheOneTheDesktopAppReads(t *testing.T) {
	raw, err := os.ReadFile("../crew/testdata/relay_format.json")
	if err != nil {
		t.Fatal(err)
	}
	var want map[string]string
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	notice := crewNotice{}.covering("turn-1", 7)
	if got := notice.text(); got != want["noticeOfOne"] {
		t.Errorf("notice = %q, want %q", got, want["noticeOfOne"])
	}
	if got := notice.covering("turn-1", 8).covering("turn-1", 9).text(); got != want["noticeOfMany"] {
		t.Errorf("notice = %q, want %q", got, want["noticeOfMany"])
	}
}
