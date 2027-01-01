package keychain

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"runtime"
)

const (
	// FormatPrefix tags key blobs wrapped by the Go daemon's keychain master key.
	FormatPrefix = "ao-kc-v1:"
)

var (
	// ErrUnavailable means the platform keychain cannot protect secrets safely.
	ErrUnavailable = errors.New("OS keychain is unavailable")
	// ErrNotFound means the requested keychain entry does not exist.
	ErrNotFound = errors.New("keychain entry not found")
)

// Backend reads and writes named secrets in the OS keychain.
type Backend interface {
	Available() bool
	Get(service, account string) (string, error)
	Set(service, account, secret string) error
	Delete(service, account string) error
}

// Protector wraps and unwraps small key blobs using a master key in Backend,
// with optional one-time fallback decryption of legacy Electron OSCrypt v10 blobs.
type Protector struct {
	backend       Backend
	service       string
	account       string
	legacyService string
	legacyAccount string
}

// NewProtector builds a Protector backed by the platform's OS keychain.
func NewProtector(service, account string) *Protector {
	return &Protector{
		backend:       defaultBackend(),
		service:       service,
		account:       account,
		legacyService: "Orchestrator.inc Safe Storage",
		legacyAccount: "Orchestrator.inc Key",
	}
}

// NewProtectorWithBackend builds a Protector backed by a custom Backend (for tests).
func NewProtectorWithBackend(backend Backend, service, account, legacyService, legacyAccount string) *Protector {
	return &Protector{
		backend:       backend,
		service:       service,
		account:       account,
		legacyService: legacyService,
		legacyAccount: legacyAccount,
	}
}

// Available reports whether the platform keychain is usable and isolates per-app secrets.
func (p *Protector) Available() bool {
	return p != nil && p.backend != nil && p.backend.Available()
}

// Encrypt wraps plain with AES-256-GCM under a 32-byte master key held in the OS keychain.
func (p *Protector) Encrypt(plain []byte) ([]byte, error) {
	if !p.Available() {
		return nil, ErrUnavailable
	}
	masterKey, err := p.masterKey(true)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	sealed := gcm.Seal(nonce, nonce, plain, nil)
	out := make([]byte, len(FormatPrefix)+len(sealed))
	copy(out, FormatPrefix)
	copy(out[len(FormatPrefix):], sealed)
	return out, nil
}

// Decrypt unwraps either a Go ao-kc-v1 blob or (when migrated is true) a legacy
// Electron macOS OSCrypt v10 blob containing a base64-encoded key.
func (p *Protector) Decrypt(blob []byte) (plain []byte, migrated bool, err error) {
	if !p.Available() {
		return nil, false, ErrUnavailable
	}
	if len(blob) > len(FormatPrefix) && string(blob[:len(FormatPrefix)]) == FormatPrefix {
		masterKey, err := p.masterKey(false)
		if err != nil {
			return nil, false, err
		}
		block, err := aes.NewCipher(masterKey)
		if err != nil {
			return nil, false, err
		}
		gcm, err := cipher.NewGCM(block)
		if err != nil {
			return nil, false, err
		}
		raw := blob[len(FormatPrefix):]
		if len(raw) < gcm.NonceSize() {
			return nil, false, errors.New("truncated ao-kc-v1 ciphertext")
		}
		plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
		if err != nil {
			return nil, false, err
		}
		return plain, false, nil
	}

	// Legacy Electron safeStorage migration path (macOS OSCrypt v10).
	if IsElectronOSCryptV10(blob) && p.legacyService != "" {
		legacyPassword, err := p.backend.Get(p.legacyService, p.legacyAccount)
		if err != nil {
			return nil, false, fmt.Errorf("read legacy Electron keychain entry: %w", err)
		}
		decryptedStr, err := UnwrapElectronOSCryptV10(blob, []byte(legacyPassword))
		if err != nil {
			return nil, false, fmt.Errorf("decrypt legacy Electron OSCrypt v10 blob: %w", err)
		}
		decoded, err := base64.StdEncoding.DecodeString(string(decryptedStr))
		if err != nil {
			return nil, false, fmt.Errorf("decode legacy vault key base64: %w", err)
		}
		return decoded, true, nil
	}

	return nil, false, errors.New("unrecognized wrapped key format")
}

// VaultPlatformSupported mirrors Electron's policy: macOS Keychain isolates
// per-app items whereas Linux Secret Service / Windows DPAPI allow same-user processes.
func VaultPlatformSupported() bool {
	return runtime.GOOS == "darwin"
}

func (p *Protector) masterKey(create bool) ([]byte, error) {
	encoded, err := p.backend.Get(p.service, p.account)
	if err == nil && encoded != "" {
		key, decErr := base64.StdEncoding.DecodeString(encoded)
		if decErr != nil || len(key) != 32 {
			return nil, errors.New("invalid keychain master key")
		}
		return key, nil
	}
	if !create {
		if err != nil {
			return nil, err
		}
		return nil, ErrNotFound
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	if err := p.backend.Set(p.service, p.account, base64.StdEncoding.EncodeToString(key)); err != nil {
		return nil, err
	}
	return key, nil
}
