// Fork addition: what the live streams of the fork's own controllers share.
package controllers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
)

const streamHeartbeat = 10 * time.Second

// openStream starts a live stream. It reports false once the request is over.
func openStream(w http.ResponseWriter, r *http.Request) (http.Flusher, bool) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		envelope.WriteAPIError(w, r, http.StatusInternalServerError, "internal", "SSE_UNSUPPORTED", "Streaming is not supported by this server", nil)
		return nil, false
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	return flusher, sendStreamEvent(w, flusher, "ready", []byte("{}"))
}

func sendStreamEvent(w http.ResponseWriter, flusher http.Flusher, name string, data []byte) bool {
	_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, data)
	flusher.Flush()
	return err == nil
}

// streamEvents sends what comes from events until it is closed or the app hangs up.
func streamEvents[T any](w http.ResponseWriter, r *http.Request, events <-chan T, name func(T) string) {
	flusher, ok := openStream(w, r)
	if !ok {
		return
	}
	heartbeat := time.NewTicker(streamHeartbeat)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-heartbeat.C:
			if !sendStreamEvent(w, flusher, "heartbeat", []byte("{}")) {
				return
			}
		case ev, ok := <-events:
			if !ok {
				return
			}
			data, err := json.Marshal(ev)
			if err == nil && !sendStreamEvent(w, flusher, name(ev), data) {
				return
			}
		}
	}
}
