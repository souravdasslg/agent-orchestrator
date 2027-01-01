package vault

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha1" //nolint:gosec // Matches Chromium OSCrypt v10 spec in migration test.
	"encoding/base64"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/crypto/pbkdf2"

	"github.com/aoagents/agent-orchestrator/backend/internal/keychain"
)

type memKeychain struct {
	entries map[string]string
}

func (m *memKeychain) Available() bool { return true }
func (m *memKeychain) Get(s, a string) (string, error) {
	v, ok := m.entries[s+"\x00"+a]
	if !ok {
		return "", keychain.ErrNotFound
	}
	return v, nil
}
func (m *memKeychain) Set(s, a, v string) error { m.entries[s+"\x00"+a] = v; return nil }
func (m *memKeychain) Delete(s, a string) error { delete(m.entries, s+"\x00"+a); return nil }

func TestTOTPAndOriginRules(t *testing.T) {
	// RFC 6238 SHA-1 test vector: seed "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ) at T=59s -> 287082.
	code, err := TOTPCode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", time.Unix(59, 0))
	if err != nil || code != "287082" {
		t.Fatalf("TOTPCode = (%q, %v), want (287082, nil)", code, err)
	}

	if !SecureCredentialOrigin("https://github.com") {
		t.Error("expected https://github.com to be secure")
	}
	if !SecureCredentialOrigin("http://localhost:3000") || !SecureCredentialOrigin("http://127.0.0.1:8080") {
		t.Error("expected loopback HTTP to be secure")
	}
	if SecureCredentialOrigin("http://example.com") {
		t.Error("expected non-loopback HTTP to be rejected")
	}
}

func TestVaultMigratesLegacyElectronKeyAndPreservesItems(t *testing.T) {
	dir := t.TempDir()
	dataKey := bytes.Repeat([]byte{0x7a}, 32)

	// Simulate an Electron-written items.sealed + OSCrypt v10 key.bin.
	sealedItems, err := Seal(dataKey, vaultContents{
		Items: []storedItem{{
			ID:        "item-1",
			Label:     "GitHub",
			Origins:   []string{"https://github.com"},
			Username:  "alice",
			Password:  "s3cr3t-pass",
			CreatedAt: "2026-01-01T00:00:00Z",
			UpdatedAt: "2026-01-01T00:00:00Z",
		}},
	})
	if err != nil {
		t.Fatalf("Seal: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "items.sealed"), sealedItems, 0o600); err != nil {
		t.Fatal(err)
	}

	legacyPass := []byte("electron-safe-storage-secret")
	derived := pbkdf2.Key(legacyPass, []byte("saltysalt"), 1003, 16, sha1.New)
	block, _ := aes.NewCipher(derived)
	plain := []byte(base64.StdEncoding.EncodeToString(dataKey))
	padLen := aes.BlockSize - (len(plain) % aes.BlockSize)
	padded := append(plain, bytes.Repeat([]byte{byte(padLen)}, padLen)...)
	ct := make([]byte, len(padded))
	cipher.NewCBCEncrypter(block, bytes.Repeat([]byte{' '}, aes.BlockSize)).CryptBlocks(ct, padded)
	legacyKeyBin := append([]byte("v10"), ct...)
	if err := os.WriteFile(filepath.Join(dir, "key.bin"), legacyKeyBin, 0o600); err != nil {
		t.Fatal(err)
	}

	kc := &memKeychain{entries: map[string]string{
		"Agent Orchestrator Safe Storage\x00Agent Orchestrator": string(legacyPass),
	}}
	protector := keychain.NewProtectorWithBackend(kc, "dev.ao.vault", "master", "Agent Orchestrator Safe Storage", "Agent Orchestrator")
	store := NewStore(dir, protector)

	items, err := store.List()
	if err != nil {
		t.Fatalf("List after legacy migration: %v", err)
	}
	if len(items) != 1 || items[0].Username != "alice" || !items[0].HasPassword {
		t.Fatalf("items = %+v, want migrated alice item", items)
	}

	// Verify key.bin was atomically re-wrapped to ao-kc-v1:.
	rewrapped, err := os.ReadFile(filepath.Join(dir, "key.bin"))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(rewrapped, []byte(keychain.FormatPrefix)) {
		t.Fatalf("key.bin was not migrated to %q prefix", keychain.FormatPrefix)
	}

	// Secret resolution works with exact origin match and rejects other origins.
	pw, err := store.ResolveSecret("item-1", "password", "https://github.com/login", "proj-1")
	if err != nil || pw != "s3cr3t-pass" {
		t.Fatalf("ResolveSecret = (%q, %v), want s3cr3t-pass", pw, err)
	}
	if _, err := store.ResolveSecret("item-1", "password", "https://evil.github.com/login", "proj-1"); err == nil {
		t.Fatal("expected origin mismatch error for subdomain")
	}
}
