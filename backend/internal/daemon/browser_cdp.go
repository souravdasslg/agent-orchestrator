package daemon

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/browsercdp"
	"github.com/aoagents/agent-orchestrator/backend/internal/browserruntime"
	"github.com/aoagents/agent-orchestrator/backend/internal/browserstream"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
)

// browserRuntimeRouter dispatches to the connected Electron panel broker when
// present, and falls back seamlessly to the Go-managed isolated Chrome CDP runtime.
type browserRuntimeRouter struct {
	electron *browserruntime.Broker
	cdp      *browsercdp.Runtime
}

func (r *browserRuntimeRouter) Status() browserruntime.Status {
	if r.electron != nil {
		if st := r.electron.Status(); st.Connected {
			return st
		}
	}
	if r.cdp != nil {
		return r.cdp.Status()
	}
	return browserruntime.Status{}
}

func (r *browserRuntimeRouter) Execute(
	ctx context.Context,
	sessionID domain.SessionID,
	action string,
	args map[string]interface{},
) (browserruntime.Result, error) {
	if r.electron != nil && r.electron.Status().Connected {
		return r.electron.Execute(ctx, sessionID, action, args)
	}
	if r.cdp != nil {
		return r.cdp.Execute(ctx, sessionID, action, args)
	}
	return browserruntime.Result{}, browserruntime.ErrUnavailable
}

// browserStreamRouter serves live JPEG screencast streams from the connected
// Electron stream broker when present, or directly from Go's browsercdp runtime.
type browserStreamRouter struct {
	electron *browserstream.Broker
	cdp      *browsercdp.Runtime
}

func (r *browserStreamRouter) Subscribe(ctx context.Context, sessionID string) (*browserstream.Subscription, error) {
	if r.electron != nil && r.electron.Connected() {
		return r.electron.Subscribe(ctx, sessionID)
	}
	if r.cdp != nil {
		return r.cdp.Subscribe(ctx, sessionID)
	}
	return nil, browserstream.ErrUnavailable
}

func (r *browserStreamRouter) Send(ctx context.Context, sessionID, typ string, payload any) error {
	if r.electron != nil && r.electron.Connected() {
		return r.electron.Send(ctx, sessionID, typ, payload)
	}
	if r.cdp != nil {
		return r.cdp.Send(ctx, sessionID, typ, payload)
	}
	return browserstream.ErrUnavailable
}

// browserLifecycleMux propagates session teardown to every configured browser runtime.
type browserLifecycleMux struct {
	lifecycles []sessionmanager.BrowserLifecycle
}

func (m *browserLifecycleMux) DestroySession(ctx context.Context, sessionID domain.SessionID) error {
	var firstErr error
	for _, lc := range m.lifecycles {
		if lc == nil {
			continue
		}
		if err := lc.DestroySession(ctx, sessionID); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}
