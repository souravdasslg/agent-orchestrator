// Fork addition (Crew). Per-session attachment isolation inside a shared
// worktree: projects shared-checkout attachments under
// `.ao/attachments/<sessionID>/` so concurrent teammates never collide on
// `attachment-1.png` and killing one member imports only its own files.
package attachmentstore

import (
	"context"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
)

// WorkspaceDirFor returns the worktree-relative attachment directory for id:
// `.ao/attachments/<sessionID>` when shared, or `.ao/attachments` otherwise.
func WorkspaceDirFor(id domain.SessionID, shared bool) string {
	if !shared || strings.TrimSpace(string(id)) == "" {
		return WorkspaceDir
	}
	return path.Join(WorkspaceDir, string(id))
}

// NameFromSessionWorkspacePath recognizes either a top-level projection
// `.ao/attachments/<name>` or a session-scoped shared projection
// `.ao/attachments/<sessionID>/<name>`.
func NameFromSessionWorkspacePath(raw string, id domain.SessionID) (string, bool) {
	if name, ok := NameFromWorkspacePath(raw); ok {
		return name, true
	}
	raw = strings.ReplaceAll(raw, `\`, "/")
	raw = strings.TrimPrefix(raw, "/")
	parts := strings.Split(raw, "/")
	if len(parts) != 4 || parts[0] != ".ao" || parts[1] != "attachments" || parts[2] != string(id) {
		return "", false
	}
	if validateName(parts[3]) != nil {
		return "", false
	}
	return parts[3], true
}

// PutSourceScoped stores the canonical copy for id and projects it into
// `.ao/attachments/<id>/<name>` when shared is true (or `.ao/attachments/<name>`
// when false).
func (s *Store) PutSourceScoped(ctx context.Context, id domain.SessionID, workspacePath, name string, src Source, shared bool) error {
	if !shared {
		return s.PutSource(ctx, id, workspacePath, name, src)
	}
	if err := s.PutCanonicalSource(ctx, id, name, src); err != nil {
		return err
	}
	if strings.TrimSpace(workspacePath) == "" {
		return nil
	}
	sessionRoot, err := s.openCanonicalSession(ctx, id, false)
	if err != nil {
		return errors.Errorf("open canonical attachment directory: %w", err)
	}
	defer func() { _ = sessionRoot.Close() }()
	rollback := func(cause error) error {
		if removeErr := sessionRoot.Remove(name); removeErr != nil && !errors.Is(removeErr, fs.ErrNotExist) {
			return errors.Join(cause, errors.Errorf("rollback canonical attachment: %w", removeErr))
		}
		return cause
	}
	canonical, _, err := openRegularFile(ctx, sessionRoot, name, noLimit)
	if err != nil {
		return rollback(errors.Errorf("open canonical attachment: %w", err))
	}
	defer func() { _ = canonical.Close() }()
	relDir := filepath.FromSlash(WorkspaceDirFor(id, true))
	if err := writeReaderAtomicUnder(ctx, workspacePath, relDir, name, canonical, false, noLimit); err != nil {
		return rollback(errors.Errorf("write shared workspace attachment: %w", err))
	}
	return nil
}

// openScopedAttachmentsRoot traverses workspacePath/.ao/attachments/<id>
// safely using os.OpenRoot, returning (nil, nil) if any segment does not exist.
func openScopedAttachmentsRoot(ctx context.Context, workspacePath string, id domain.SessionID) (*os.Root, error) {
	cur, err := os.OpenRoot(workspacePath)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, errors.Errorf("open workspace root: %w", err)
	}
	for _, segment := range []string{".ao", "attachments", string(id)} {
		next, childErr := openChildDir(ctx, cur, segment, false, 0)
		_ = cur.Close()
		if errors.Is(childErr, fs.ErrNotExist) {
			return nil, nil
		}
		if childErr != nil {
			return nil, errors.Errorf("open workspace %s directory: %w", segment, childErr)
		}
		cur = next
	}
	return cur, nil
}

// ImportWorkspaceScoped imports only `.ao/attachments/<id>/` when shared is
// true, leaving teammates' files untouched.
func (s *Store) ImportWorkspaceScoped(ctx context.Context, id domain.SessionID, workspacePath string, shared bool) error {
	if !shared {
		return s.ImportWorkspace(ctx, id, workspacePath)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := validateSessionID(id); err != nil {
		return err
	}
	if strings.TrimSpace(workspacePath) == "" {
		return errors.New("attachment workspace path is empty")
	}
	sourceRoot, err := openScopedAttachmentsRoot(ctx, workspacePath, id)
	if err != nil || sourceRoot == nil {
		return err
	}
	defer func() { _ = sourceRoot.Close() }()
	entries, err := fs.ReadDir(sourceRoot.FS(), ".")
	if err != nil {
		return errors.Errorf("list session workspace attachments: %w", err)
	}
	var sessionRoot *os.Root
	defer func() {
		if sessionRoot != nil {
			_ = sessionRoot.Close()
		}
	}()
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		name := entry.Name()
		if validateName(name) != nil {
			continue
		}
		file, _, err := openRegularFile(ctx, sourceRoot, name, noLimit)
		if err != nil {
			continue
		}
		if sessionRoot == nil {
			sessionRoot, err = s.openCanonicalSession(ctx, id, true)
			if err != nil {
				_ = file.Close()
				return errors.Errorf("open canonical attachment directory: %w", err)
			}
		}
		if _, statErr := sessionRoot.Lstat(name); errors.Is(statErr, fs.ErrNotExist) {
			_ = writeReaderAtomicRoot(ctx, sessionRoot, ".", name, file, false, MaxFileBytes)
		}
		_ = file.Close()
	}
	return nil
}
