package keychain

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha1" //nolint:gosec // Matches Chromium OSCrypt v10 specification for test fixture generation.
	"encoding/base64"
	"testing"

	"golang.org/x/crypto/pbkdf2"
)

type memoryBackend struct {
	available bool
	entries   map[string]string
}

func (m *memoryBackend) Available() bool { return m.available }
func (m *memoryBackend) Get(service, account string) (string, error) {
	v, ok := m.entries[service+"\x00"+account]
	if !ok {
		return "", ErrNotFound
	}
	return v, nil
}
func (m *memoryBackend) Set(service, account, secret string) error {
	m.entries[service+"\x00"+account] = secret
	return nil
}
func (m *memoryBackend) Delete(service, account string) error {
	delete(m.entries, service+"\x00"+account)
	return nil
}

func encryptLegacyOSCryptV10(plain, password []byte) []byte {
	key := pbkdf2.Key(password, []byte(osCryptSalt), osCryptMacIterations, osCryptKeyLength, sha1.New)
	block, _ := aes.NewCipher(key)
	padLen := aes.BlockSize - (len(plain) % aes.BlockSize)
	padded := append(append([]byte(nil), plain...), bytes.Repeat([]byte{byte(padLen)}, padLen)...)
	ct := make([]byte, len(padded))
	cipher.NewCBCEncrypter(block, osCryptIV).CryptBlocks(ct, padded)
	return append([]byte(osCryptV10Prefix), ct...)
}

func TestProtectorRoundTripAndOSCryptMigration(t *testing.T) {
	backend := &memoryBackend{
		available: true,
		entries: map[string]string{
			"Agent Orchestrator Safe Storage\x00Agent Orchestrator": "legacy-mac-keychain-pass",
		},
	}
	p := NewProtectorWithBackend(backend, "dev.ao.vault", "master", "Agent Orchestrator Safe Storage", "Agent Orchestrator")

	// Native ao-kc-v1 round trip.
	key := bytes.Repeat([]byte{0x42}, 32)
	sealed, err := p.Encrypt(key)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if !bytes.HasPrefix(sealed, []byte(FormatPrefix)) {
		t.Fatalf("sealed missing prefix %q", FormatPrefix)
	}
	got, migrated, err := p.Decrypt(sealed)
	if err != nil || migrated || !bytes.Equal(got, key) {
		t.Fatalf("Decrypt native = (%x, %v, %v), want (%x, false, nil)", got, migrated, err, key)
	}

	// Legacy Electron macOS OSCrypt v10 blob containing base64(key).
	legacyBlob := encryptLegacyOSCryptV10([]byte(base64.StdEncoding.EncodeToString(key)), []byte("legacy-mac-keychain-pass"))
	gotLegacy, migratedLegacy, err := p.Decrypt(legacyBlob)
	if err != nil || !migratedLegacy || !bytes.Equal(gotLegacy, key) {
		t.Fatalf("Decrypt legacy OSCrypt = (%x, %v, %v), want (%x, true, nil)", gotLegacy, migratedLegacy, err, key)
	}
}
