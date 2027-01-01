package vault

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/browsercdp"
	"github.com/aoagents/agent-orchestrator/backend/internal/browserruntime"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const isolatedVaultWorld = "ao-vault"

// CDPFiller implements browsercdp.VaultHandler, typing vault secrets directly
// into verified DOM fields via isolated-world CDP Input.insertText.
type CDPFiller struct {
	store *Store
}

// NewCDPFiller wraps Store with CDP isolated-world autofill.
func NewCDPFiller(store *Store) *CDPFiller {
	return &CDPFiller{store: store}
}

// Describe identifies which saved credential matches the page without returning any secret.
func (f *CDPFiller) Describe(_ context.Context, _ domain.SessionID, target browsercdp.VaultFillTarget, args map[string]interface{}) (any, error) {
	origin := pageOrigin(target.PageURL)
	projectID, _ := args["projectId"].(string)
	itemID, _ := args["itemId"].(string)
	candidates, err := f.store.Candidates(target.PageURL, projectID)
	if err != nil {
		return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_UNAVAILABLE", Message: err.Error()}
	}
	var chosen *ItemSummary
	if itemID != "" {
		for i := range candidates {
			if candidates[i].ID == itemID {
				chosen = &candidates[i]
				break
			}
		}
	} else if len(candidates) == 1 {
		chosen = &candidates[0]
	}

	var itemRef any
	if chosen != nil {
		itemRef = map[string]any{
			"id":       chosen.ID,
			"label":    chosen.Label,
			"username": chosen.Username,
		}
	}
	return map[string]any{
		"origin":     origin,
		"pageUrl":    target.PageURL,
		"pageTitle":  target.PageTitle,
		"item":       itemRef,
		"candidates": candidates,
	}, nil
}

// Fill types an approved credential field or login form directly via CDP Input.insertText.
func (f *CDPFiller) Fill(ctx context.Context, sessionID domain.SessionID, action string, target browsercdp.VaultFillTarget, args map[string]interface{}) (any, error) {
	origin := pageOrigin(target.PageURL)
	approvedOrigin, _ := args["approvedOrigin"].(string)
	if approvedOrigin == "" || approvedOrigin != origin {
		return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_ORIGIN_MISMATCH", Message: "Page origin does not match approved origin"}
	}
	if !SecureCredentialOrigin(origin) {
		return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_INSECURE_ORIGIN", Message: "Refusing to fill secret over insecure HTTP"}
	}
	itemID, _ := args["itemId"].(string)
	projectID, _ := args["projectId"].(string)
	if itemID == "" {
		return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_NO_MATCH", Message: "itemId is required"}
	}

	if action == "fill-secret" {
		field, _ := args["field"].(string)
		if field == "" {
			field = "password"
		}
		secret, err := f.store.ResolveSecret(itemID, field, target.PageURL, projectID)
		if err != nil {
			_ = f.store.Audit(AuditEntry{Origin: origin, SessionID: string(sessionID), ItemID: itemID, Field: field, Outcome: "error", Reason: err.Error()})
			return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_ERROR", Message: err.Error()}
		}
		if err := f.insertIntoFocusedField(ctx, target, secret); err != nil {
			_ = f.store.Audit(AuditEntry{Origin: origin, SessionID: string(sessionID), ItemID: itemID, Field: field, Outcome: "denied", Reason: err.Error()})
			return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_FILL_REFUSED", Message: err.Error()}
		}
		_ = f.store.Audit(AuditEntry{Origin: origin, SessionID: string(sessionID), ItemID: itemID, Field: field, Outcome: "filled"})
		return map[string]any{"filled": []string{field}, "origin": origin, "masked": "••••"}, nil
	}

	// action == "login": detect visible username/password/TOTP fields in an isolated world.
	filled := []string{}
	roles, err := f.detectLoginFields(ctx, target)
	if err != nil {
		return nil, browserruntime.CommandError{Code: "BROWSER_VAULT_FILL_REFUSED", Message: err.Error()}
	}
	for _, field := range []string{"username", "password", "totp"} {
		idx, ok := roles[field]
		if !ok {
			continue
		}
		secret, err := f.store.ResolveSecret(itemID, field, target.PageURL, projectID)
		if err != nil || secret == "" {
			continue
		}
		if err := f.focusAndInsertField(ctx, target, idx, secret); err != nil {
			continue
		}
		filled = append(filled, field)
	}
	outcome := "filled"
	if len(filled) == 0 {
		outcome = "denied"
	}
	_ = f.store.Audit(AuditEntry{Origin: origin, SessionID: string(sessionID), ItemID: itemID, Field: "login", Outcome: outcome})
	return map[string]any{"filled": filled, "origin": origin}, nil
}

func (f *CDPFiller) insertIntoFocusedField(ctx context.Context, target browsercdp.VaultFillTarget, secret string) error {
	ctxID, err := isolatedWorldContext(ctx, target)
	if err != nil {
		return err
	}
	var res struct {
		Result struct {
			Value bool `json:"value"`
		} `json:"result"`
	}
	if err := target.Client.Call(ctx, target.CDPSessionID, "Runtime.evaluate", map[string]any{
		"contextId": ctxID,
		"expression": `(() => {
			const el = document.activeElement;
			if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return false;
			if (el.disabled || el.readOnly) return false;
			if (typeof el.select === 'function') el.select();
			return true;
		})()`,
		"returnByValue": true,
	}, &res); err != nil {
		return err
	}
	if !res.Result.Value {
		return fmt.Errorf("no verifiable focused input field")
	}
	return target.Client.Call(ctx, target.CDPSessionID, "Input.insertText", map[string]any{"text": secret}, nil)
}

func (f *CDPFiller) detectLoginFields(ctx context.Context, target browsercdp.VaultFillTarget) (map[string]int, error) {
	ctxID, err := isolatedWorldContext(ctx, target)
	if err != nil {
		return nil, err
	}
	var res struct {
		Result struct {
			Value json.RawMessage `json:"value"`
		} `json:"result"`
	}
	if err := target.Client.Call(ctx, target.CDPSessionID, "Runtime.evaluate", map[string]any{
		"contextId": ctxID,
		"expression": `(() => {
			const visible = (el) => {
				const r = el.getBoundingClientRect();
				const s = getComputedStyle(el);
				return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.disabled && !el.readOnly;
			};
			const inputs = [...document.querySelectorAll('input')].filter(visible);
			const roles = {};
			const otp = /one.?time|otp|totp|2fa|mfa|verification|authenticator|auth.?code|security.?code|^code$/i;
			const otpHint = (el) => [el.name, el.id, el.getAttribute('aria-label'), el.placeholder].some((v) => v && otp.test(v.trim()));
			const totp = inputs.findIndex((el) => el.autocomplete === 'one-time-code' || (el.type !== 'password' && otpHint(el)));
			const pw = inputs.findIndex((el) => el.type === 'password' && el.autocomplete !== 'new-password');
			if (pw >= 0) {
				roles.password = pw;
				const form = inputs[pw].form;
				let user = inputs.findIndex((el) => el.autocomplete === 'username' && (!form || el.form === form));
				if (user < 0) {
					for (let i = pw - 1; i >= 0; i--) {
						if (['text','email','tel',''].includes(inputs[i].type) && (!form || inputs[i].form === form)) { user = i; break; }
					}
				}
				if (user >= 0) roles.username = user;
			} else if (totp >= 0) {
				roles.totp = totp;
			}
			window.__aoVaultFields = inputs;
			return roles;
		})()`,
		"returnByValue": true,
	}, &res); err != nil {
		return nil, err
	}
	roles := map[string]int{}
	_ = json.Unmarshal(res.Result.Value, &roles)
	return roles, nil
}

func (f *CDPFiller) focusAndInsertField(ctx context.Context, target browsercdp.VaultFillTarget, index int, secret string) error {
	ctxID, err := isolatedWorldContext(ctx, target)
	if err != nil {
		return err
	}
	var res struct {
		Result struct {
			Value bool `json:"value"`
		} `json:"result"`
	}
	if err := target.Client.Call(ctx, target.CDPSessionID, "Runtime.evaluate", map[string]any{
		"contextId":     ctxID,
		"expression":    fmt.Sprintf(`(() => { const el = (window.__aoVaultFields || [])[%d]; if (!el) return false; el.focus(); if (typeof el.select === 'function') el.select(); return document.activeElement === el; })()`, index),
		"returnByValue": true,
	}, &res); err != nil {
		return err
	}
	if !res.Result.Value {
		return fmt.Errorf("field %d could not be focused", index)
	}
	return target.Client.Call(ctx, target.CDPSessionID, "Input.insertText", map[string]any{"text": secret}, nil)
}

func isolatedWorldContext(ctx context.Context, target browsercdp.VaultFillTarget) (int, error) {
	var tree struct {
		FrameTree struct {
			Frame struct {
				ID string `json:"id"`
			} `json:"frame"`
		} `json:"frameTree"`
	}
	if err := target.Client.Call(ctx, target.CDPSessionID, "Page.getFrameTree", nil, &tree); err != nil {
		return 0, err
	}
	var world struct {
		ExecutionContextID int `json:"executionContextId"`
	}
	if err := target.Client.Call(ctx, target.CDPSessionID, "Page.createIsolatedWorld", map[string]any{
		"frameId":   tree.FrameTree.Frame.ID,
		"worldName": isolatedVaultWorld,
	}, &world); err != nil {
		return 0, err
	}
	return world.ExecutionContextID, nil
}

func pageOrigin(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "null"
	}
	return u.Scheme + "://" + u.Host
}
