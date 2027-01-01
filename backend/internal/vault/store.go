package vault

import (
	"bufio"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/aoagents/agent-orchestrator/backend/internal/keychain"
)

const auditReadLimit = 500

// ErrKeyLost indicates items.sealed exists but key.bin cannot be unwrapped.
var ErrKeyLost = errors.New("saved passwords cannot be opened: system keychain could not unlock their key")

// ItemInput is the create/update payload from the desktop vault UI.
type ItemInput struct {
	ID              string   `json:"id,omitempty"`
	Label           string   `json:"label,omitempty"`
	Origins         []string `json:"origins"`
	Username        string   `json:"username"`
	Password        string   `json:"password"`
	TOTPSeed        *string  `json:"totpSeed,omitempty"`
	AllowedProjects []string `json:"allowedProjects"`
}

// ItemSummary is the secret-free view returned to the renderer.
type ItemSummary struct {
	ID              string   `json:"id"`
	Label           string   `json:"label"`
	Origins         []string `json:"origins"`
	Username        string   `json:"username"`
	HasPassword     bool     `json:"hasPassword"`
	HasTOTP         bool     `json:"hasTotp"`
	AllowedProjects []string `json:"allowedProjects"`
	CreatedAt       string   `json:"createdAt"`
	UpdatedAt       string   `json:"updatedAt"`
}

// AuditEntry records one fill attempt without any secret material.
type AuditEntry struct {
	Time      string `json:"time"`
	Origin    string `json:"origin"`
	SessionID string `json:"sessionId"`
	ItemID    string `json:"itemId"`
	ItemLabel string `json:"itemLabel,omitempty"`
	Field     string `json:"field"`
	Outcome   string `json:"outcome"`
	Reason    string `json:"reason,omitempty"`
}

type storedItem struct {
	ID              string   `json:"id"`
	Label           string   `json:"label"`
	Origins         []string `json:"origins"`
	Username        string   `json:"username"`
	Password        string   `json:"password"`
	TOTPSeed        string   `json:"totpSeed,omitempty"`
	AllowedProjects []string `json:"allowedProjects"`
	CreatedAt       string   `json:"createdAt"`
	UpdatedAt       string   `json:"updatedAt"`
}

type vaultContents struct {
	Items []storedItem `json:"items"`
}

// KeyProtector abstracts OS keychain wrapping/unwrapping for Store.
type KeyProtector interface {
	Available() bool
	Encrypt(plain []byte) ([]byte, error)
	Decrypt(blob []byte) (plain []byte, migrated bool, err error)
}

// Store persists encrypted credentials under <dataDir>/vault.
type Store struct {
	dir       string
	protector KeyProtector
	now       func() time.Time

	mu  sync.Mutex
	key []byte
}

// NewStore creates a credential vault store under dir.
func NewStore(dir string, protector KeyProtector) *Store {
	if protector == nil {
		protector = keychain.NewProtector("dev.agent-orchestrator.desktop.vault", "vault-master-key")
	}
	return &Store{
		dir:       dir,
		protector: protector,
		now:       time.Now,
	}
}

// Available reports whether the vault can protect secrets on this platform.
func (s *Store) Available() bool {
	return s.protector != nil && s.protector.Available()
}

// List returns all saved item summaries without plaintext secrets.
func (s *Store) List() ([]ItemSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	contents, err := s.readLocked()
	if err != nil {
		return nil, err
	}
	out := make([]ItemSummary, 0, len(contents.Items))
	for _, item := range contents.Items {
		out = append(out, summarize(item))
	}
	return out, nil
}

// Save creates or updates one saved credential.
func (s *Store) Save(in ItemInput) (ItemSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	seen := map[string]struct{}{}
	origins := make([]string, 0, len(in.Origins))
	for _, raw := range in.Origins {
		norm, err := NormalizeOrigin(raw)
		if err != nil {
			return ItemSummary{}, err
		}
		if !SecureCredentialOrigin(norm) {
			return ItemSummary{}, fmt.Errorf("%s uses plain HTTP; saved passwords only fill over HTTPS or loopback", norm)
		}
		if _, dup := seen[norm]; !dup {
			seen[norm] = struct{}{}
			origins = append(origins, norm)
		}
	}
	if len(origins) == 0 {
		return ItemSummary{}, errors.New("add at least one site")
	}

	contents, err := s.readLocked()
	if err != nil {
		return ItemSummary{}, err
	}

	nowStr := s.now().UTC().Format(time.RFC3339Nano)
	existingIdx := -1
	if in.ID != "" {
		for i, item := range contents.Items {
			if item.ID == in.ID {
				existingIdx = i
				break
			}
		}
		if existingIdx < 0 {
			return ItemSummary{}, errors.New("credential not found")
		}
	}

	password := in.Password
	if password == "" && existingIdx >= 0 {
		password = contents.Items[existingIdx].Password
	}
	if password == "" {
		return ItemSummary{}, errors.New("password is required")
	}

	var totpSeed string
	if existingIdx >= 0 {
		totpSeed = contents.Items[existingIdx].TOTPSeed
	}
	if in.TOTPSeed != nil {
		trimmed := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(*in.TOTPSeed), " ", ""))
		totpSeed = trimmed
	}
	if totpSeed != "" {
		if _, err := TOTPCode(totpSeed, s.now()); err != nil {
			return ItemSummary{}, err
		}
	}

	label := strings.TrimSpace(in.Label)
	if label == "" {
		if u, err := url.Parse(origins[0]); err == nil {
			label = u.Host
		}
	}

	projSeen := map[string]struct{}{}
	projects := make([]string, 0, len(in.AllowedProjects))
	for _, p := range in.AllowedProjects {
		p = strings.TrimSpace(p)
		if p != "" {
			if _, ok := projSeen[p]; !ok {
				projSeen[p] = struct{}{}
				projects = append(projects, p)
			}
		}
	}

	item := storedItem{
		ID:              uuid.NewString(),
		Label:           label,
		Origins:         origins,
		Username:        in.Username,
		Password:        password,
		TOTPSeed:        totpSeed,
		AllowedProjects: projects,
		CreatedAt:       nowStr,
		UpdatedAt:       nowStr,
	}
	if existingIdx >= 0 {
		item.ID = contents.Items[existingIdx].ID
		item.CreatedAt = contents.Items[existingIdx].CreatedAt
		contents.Items[existingIdx] = item
	} else {
		contents.Items = append(contents.Items, item)
	}
	if err := s.writeLocked(contents); err != nil {
		return ItemSummary{}, err
	}
	return summarize(item), nil
}

// Delete removes one saved credential by ID.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	contents, err := s.readLocked()
	if err != nil {
		return err
	}
	filtered := contents.Items[:0]
	for _, item := range contents.Items {
		if item.ID != id {
			filtered = append(filtered, item)
		}
	}
	contents.Items = filtered
	return s.writeLocked(contents)
}

// Reset deletes items.sealed and key.bin for recovery when a keychain key is lost.
func (s *Store) Reset() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = os.Remove(filepath.Join(s.dir, "items.sealed"))
	_ = os.Remove(filepath.Join(s.dir, "key.bin"))
	s.key = nil
	return nil
}

// Candidates returns items eligible for pageURL and projectID without secrets.
func (s *Store) Candidates(pageURL, projectID string) ([]ItemSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	contents, err := s.readLocked()
	if err != nil {
		return nil, err
	}
	out := make([]ItemSummary, 0)
	for _, item := range contents.Items {
		if OriginAllowed(item.Origins, pageURL) && projectAllowed(item, projectID) {
			out = append(out, summarize(item))
		}
	}
	return out, nil
}

// ResolveSecret returns the plaintext field value for immediate CDP insertion only.
func (s *Store) ResolveSecret(itemID, field, pageURL, projectID string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	contents, err := s.readLocked()
	if err != nil {
		return "", err
	}
	for _, item := range contents.Items {
		if item.ID != itemID {
			continue
		}
		if !OriginAllowed(item.Origins, pageURL) {
			return "", errors.New("page origin does not match this credential")
		}
		if !projectAllowed(item, projectID) {
			return "", errors.New("this project may not use this credential")
		}
		switch field {
		case "username":
			return item.Username, nil
		case "password":
			return item.Password, nil
		case "totp":
			if item.TOTPSeed == "" {
				return "", errors.New("this credential has no TOTP seed")
			}
			return TOTPCode(item.TOTPSeed, s.now())
		default:
			return "", fmt.Errorf("unknown credential field %q", field)
		}
	}
	return "", errors.New("credential not found")
}

// Audit appends one fill attempt to audit.jsonl.
func (s *Store) Audit(entry AuditEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if entry.Time == "" {
		entry.Time = s.now().UTC().Format(time.RFC3339Nano)
	}
	if entry.ItemLabel == "" && entry.ItemID != "" {
		if contents, err := s.readLocked(); err == nil {
			for _, item := range contents.Items {
				if item.ID == entry.ItemID {
					entry.ItemLabel = item.Label
					break
				}
			}
		}
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	line, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(s.dir, "audit.jsonl"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	_, err = f.Write(append(line, '\n'))
	return err
}

// ReadAudit returns up to limit recent audit entries, newest first.
func (s *Store) ReadAudit(limit int) ([]AuditEntry, error) {
	if limit <= 0 {
		limit = auditReadLimit
	}
	f, err := os.Open(filepath.Join(s.dir, "audit.jsonl"))
	if errors.Is(err, os.ErrNotExist) {
		return []AuditEntry{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()

	var all []AuditEntry
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 16*1024), 256*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var e AuditEntry
		if json.Unmarshal([]byte(line), &e) == nil {
			all = append(all, e)
		}
	}
	out := make([]AuditEntry, 0, min(len(all), limit))
	for i := len(all) - 1; i >= 0 && len(out) < limit; i-- {
		out = append(out, all[i])
	}
	return out, nil
}

func (s *Store) readLocked() (vaultContents, error) {
	raw, err := os.ReadFile(filepath.Join(s.dir, "items.sealed"))
	if errors.Is(err, os.ErrNotExist) {
		return vaultContents{Items: []storedItem{}}, nil
	}
	if err != nil {
		return vaultContents{}, err
	}
	key, err := s.dataKeyLocked(false)
	if err != nil {
		return vaultContents{}, err
	}
	if len(key) == 0 {
		return vaultContents{}, ErrKeyLost
	}
	var contents vaultContents
	if err := OpenSealed(key, raw, &contents); err != nil {
		return vaultContents{}, ErrKeyLost
	}
	if contents.Items == nil {
		contents.Items = []storedItem{}
	}
	return contents, nil
}

func (s *Store) writeLocked(contents vaultContents) error {
	key, err := s.dataKeyLocked(true)
	if err != nil {
		return err
	}
	sealed, err := Seal(key, contents)
	if err != nil {
		return err
	}
	return atomicWriteFile(filepath.Join(s.dir, "items.sealed"), sealed)
}

func (s *Store) dataKeyLocked(create bool) ([]byte, error) {
	if len(s.key) == 32 {
		return s.key, nil
	}
	if !s.Available() {
		return nil, keychain.ErrUnavailable
	}
	keyFile := filepath.Join(s.dir, "key.bin")
	wrapped, err := os.ReadFile(keyFile)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err == nil {
		plain, migrated, decErr := s.protector.Decrypt(wrapped)
		if decErr != nil || len(plain) != 32 {
			return nil, ErrKeyLost
		}
		if migrated {
			if rewrapped, encErr := s.protector.Encrypt(plain); encErr == nil {
				_ = atomicWriteFile(keyFile, rewrapped)
			}
		}
		s.key = plain
		return s.key, nil
	}
	if !create {
		return nil, nil
	}
	if _, statErr := os.Stat(filepath.Join(s.dir, "items.sealed")); statErr == nil {
		return nil, ErrKeyLost
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	wrappedNew, err := s.protector.Encrypt(key)
	if err != nil {
		return nil, err
	}
	if err := atomicWriteFile(keyFile, wrappedNew); err != nil {
		return nil, err
	}
	s.key = key
	return s.key, nil
}

func summarize(item storedItem) ItemSummary {
	projects := item.AllowedProjects
	if projects == nil {
		projects = []string{}
	}
	return ItemSummary{
		ID:              item.ID,
		Label:           item.Label,
		Origins:         item.Origins,
		Username:        item.Username,
		HasPassword:     item.Password != "",
		HasTOTP:         item.TOTPSeed != "",
		AllowedProjects: projects,
		CreatedAt:       item.CreatedAt,
		UpdatedAt:       item.UpdatedAt,
	}
}

func projectAllowed(item storedItem, projectID string) bool {
	if len(item.AllowedProjects) == 0 {
		return true
	}
	for _, p := range item.AllowedProjects {
		if p == projectID {
			return true
		}
	}
	return false
}

func atomicWriteFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}
