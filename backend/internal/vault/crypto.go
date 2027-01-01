package vault

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" //nolint:gosec // RFC 6238 TOTP uses HMAC-SHA1 by default.
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type sealedEnvelope struct {
	V   int    `json:"v"`
	IV  string `json:"iv"`
	Tag string `json:"tag"`
	CT  string `json:"ct"`
}

// Seal encrypts value using the exact v1 AES-256-GCM JSON envelope used by Electron's browser-vault.ts.
func Seal(key []byte, value any) ([]byte, error) {
	if len(key) != 32 {
		return nil, errors.New("vault key must be 32 bytes")
	}
	plain, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	iv := make([]byte, 12)
	if _, err := io.ReadFull(rand.Reader, iv); err != nil {
		return nil, err
	}
	full := gcm.Seal(nil, iv, plain, nil)
	tagOffset := len(full) - gcm.Overhead()
	env := sealedEnvelope{
		V:   1,
		IV:  base64.StdEncoding.EncodeToString(iv),
		Tag: base64.StdEncoding.EncodeToString(full[tagOffset:]),
		CT:  base64.StdEncoding.EncodeToString(full[:tagOffset]),
	}
	return json.Marshal(env)
}

// OpenSealed decrypts a v1 AES-256-GCM envelope produced by either Electron or Go.
func OpenSealed(key, data []byte, out any) error {
	if len(key) != 32 {
		return errors.New("vault key must be 32 bytes")
	}
	var env sealedEnvelope
	if err := json.Unmarshal(data, &env); err != nil {
		return err
	}
	if env.V != 1 {
		return errors.New("unsupported vault format")
	}
	iv, err := base64.StdEncoding.DecodeString(env.IV)
	if err != nil {
		return err
	}
	tag, err := base64.StdEncoding.DecodeString(env.Tag)
	if err != nil {
		return err
	}
	ct, err := base64.StdEncoding.DecodeString(env.CT)
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	combined := make([]byte, len(ct)+len(tag))
	copy(combined, ct)
	copy(combined[len(ct):], tag)
	plain, err := gcm.Open(nil, iv, combined, nil)
	if err != nil {
		return err
	}
	return json.Unmarshal(plain, out)
}

// TOTPCode computes an RFC 6238 6-digit SHA-1 TOTP code.
func TOTPCode(seed string, now time.Time) (string, error) {
	cleaned := strings.ToUpper(strings.NewReplacer(" ", "", "\t", "", "\n", "", "-", "", "=", "").Replace(seed))
	if cleaned == "" {
		return "", errors.New("TOTP seed is empty")
	}
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(cleaned)
	if err != nil {
		return "", errors.New("TOTP seed is not valid base32")
	}
	if len(key) == 0 {
		return "", errors.New("TOTP seed is empty")
	}
	var counter [8]byte
	step := now.Unix() / 30
	if step < 0 {
		step = 0
	}
	binary.BigEndian.PutUint64(counter[:], uint64(step)) //nolint:gosec // Clamped non-negative above.
	mac := hmac.New(sha1.New, key)
	_, _ = mac.Write(counter[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	code := (binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff) % 1_000_000
	return fmt.Sprintf("%06d", code), nil
}

var schemePrefixRe = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9+.-]*://`)

// NormalizeOrigin normalizes a user-entered host or URL into an exact http(s) origin.
func NormalizeOrigin(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("site origin is empty")
	}
	if !schemePrefixRe.MatchString(trimmed) && !strings.HasPrefix(strings.ToLower(trimmed), "javascript:") &&
		!strings.HasPrefix(strings.ToLower(trimmed), "data:") && !strings.HasPrefix(strings.ToLower(trimmed), "about:") {
		trimmed = "https://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", err
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return "", errors.New("only http and https sites can hold credentials")
	}
	if u.Hostname() == "" {
		return "", errors.New("site has no host")
	}
	return u.Scheme + "://" + u.Host, nil
}

// SecureCredentialOrigin permits HTTPS everywhere and HTTP only on loopback.
func SecureCredentialOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme == "https" {
		return true
	}
	if u.Scheme != "http" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// OriginAllowed performs exact origin equality matching (scheme, host, port).
func OriginAllowed(itemOrigins []string, pageURL string) bool {
	u, err := url.Parse(pageURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return false
	}
	pageOrigin := u.Scheme + "://" + u.Host
	for _, allowed := range itemOrigins {
		if allowed == pageOrigin {
			return true
		}
	}
	return false
}
