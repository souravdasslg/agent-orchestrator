// Fork addition (Map): standalone SQLite database for a project checkout's codemap.
// Stored at <DataDir>/codemap/<projectId>/<checkout-hash>.db, completely separate from ao.db.
package codemap

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	moderncsqlite "modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

// SchemaVersion is bumped whenever the codemap SQLite schema changes;
// opening an older database clears and recreates it automatically.
const SchemaVersion = 1

const storePragmas = "?_pragma=journal_mode(WAL)" +
	"&_pragma=busy_timeout(5000)" +
	"&_pragma=synchronous(NORMAL)" +
	"&_pragma=foreign_keys(ON)" +
	"&_pragma=journal_size_limit(33554432)"

var schemaStatements = []string{
	`CREATE TABLE file (
		path     TEXT PRIMARY KEY,
		language TEXT NOT NULL,
		hash     TEXT NOT NULL,
		lines    INTEGER NOT NULL DEFAULT 0,
		parsed   INTEGER NOT NULL DEFAULT 1,
		group_id TEXT NOT NULL DEFAULT '',
		pkg      TEXT NOT NULL DEFAULT ''
	)`,
	`CREATE INDEX idx_file_group ON file (group_id)`,
	`CREATE INDEX idx_file_pkg ON file (pkg)`,
	`CREATE TABLE node (
		id         TEXT PRIMARY KEY,
		kind       TEXT NOT NULL,
		name       TEXT NOT NULL,
		path       TEXT NOT NULL,
		line_start INTEGER NOT NULL DEFAULT 0,
		line_end   INTEGER NOT NULL DEFAULT 0,
		precision  TEXT NOT NULL DEFAULT 'resolved',
		source     TEXT NOT NULL DEFAULT '',
		pkg        TEXT NOT NULL DEFAULT '',
		group_id   TEXT NOT NULL DEFAULT '',
		layer      TEXT NOT NULL DEFAULT '',
		meta_json  TEXT NOT NULL DEFAULT '{}'
	)`,
	`CREATE INDEX idx_node_kind ON node (kind)`,
	`CREATE INDEX idx_node_path ON node (path)`,
	`CREATE INDEX idx_node_group ON node (group_id)`,
	`CREATE INDEX idx_node_pkg ON node (pkg)`,
	`CREATE INDEX idx_node_layer ON node (layer)`,
	`CREATE TABLE edge (
		id        INTEGER PRIMARY KEY AUTOINCREMENT,
		kind      TEXT NOT NULL,
		from_id   TEXT NOT NULL,
		to_id     TEXT NOT NULL,
		count     INTEGER NOT NULL DEFAULT 1,
		precision TEXT NOT NULL DEFAULT 'resolved',
		source    TEXT NOT NULL DEFAULT '',
		UNIQUE (kind, from_id, to_id)
	)`,
	`CREATE INDEX idx_edge_from ON edge (from_id)`,
	`CREATE INDEX idx_edge_to ON edge (to_id)`,
	`CREATE INDEX idx_edge_kind ON edge (kind)`,
	`CREATE TABLE evidence (
		id        INTEGER PRIMARY KEY AUTOINCREMENT,
		edge_id   INTEGER NOT NULL REFERENCES edge(id) ON DELETE CASCADE,
		file_path TEXT NOT NULL,
		line      INTEGER NOT NULL DEFAULT 0,
		detail    TEXT NOT NULL DEFAULT ''
	)`,
	`CREATE INDEX idx_evidence_edge ON evidence (edge_id)`,
	`CREATE INDEX idx_evidence_file ON evidence (file_path)`,
	`CREATE TABLE rollup (
		scope   TEXT NOT NULL,
		from_id TEXT NOT NULL,
		to_id   TEXT NOT NULL,
		kind    TEXT NOT NULL,
		count   INTEGER NOT NULL DEFAULT 0,
		upward  INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (scope, from_id, to_id, kind)
	)`,
	`CREATE INDEX idx_rollup_scope ON rollup (scope)`,
	`CREATE TABLE layer_rule (
		glob     TEXT NOT NULL,
		layer    TEXT NOT NULL,
		origin   TEXT NOT NULL CHECK (origin IN ('user', 'default')),
		priority INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (glob, origin)
	)`,
	`CREATE TABLE meta (
		key   TEXT PRIMARY KEY,
		value TEXT NOT NULL
	)`,
	`CREATE VIRTUAL TABLE codemap_fts USING fts5(
		node_id UNINDEXED,
		kind,
		name,
		path,
		pkg,
		tokenize='unicode61 remove_diacritics 2'
	)`,
}

// Store wraps a single-writer SQLite connection for one checkout's codemap.
type Store struct {
	mu     sync.Mutex
	db     *sql.DB
	dbPath string
}

// CheckoutHash returns a stable 16-hex-character identifier for a checkout path.
func CheckoutHash(checkoutPath string) string {
	clean := filepath.Clean(checkoutPath)
	sum := sha256.Sum256([]byte(clean))
	return hex.EncodeToString(sum[:8])
}

// DatabasePath returns <DataDir>/codemap/<projectId>/<checkout-hash>.db.
func DatabasePath(dataDir, projectID, checkoutPath string) string {
	safeProj := sanitizePathPart(projectID)
	return filepath.Join(dataDir, "codemap", safeProj, CheckoutHash(checkoutPath)+".db")
}

func sanitizePathPart(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "_default"
	}
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	out := strings.Trim(b.String(), ".")
	if out == "" {
		return "_default"
	}
	return out
}

// OpenStore opens (or rebuilds on version mismatch / corruption) the codemap DB for a checkout.
func OpenStore(dataDir, projectID, checkoutPath string) (*Store, error) {
	return OpenStoreAtPath(DatabasePath(dataDir, projectID, checkoutPath), SchemaVersion)
}

// OpenStoreAtPath opens a codemap DB at an explicit path with a target schema version.
func OpenStoreAtPath(dbPath string, targetVersion int) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o750); err != nil {
		return nil, fmt.Errorf("create codemap dir: %w", err)
	}
	db, err := openStoreDB(dbPath, targetVersion)
	if err != nil && isDBDamaged(err) {
		if rmErr := removeDBFiles(dbPath); rmErr != nil {
			return nil, errors.Join(err, rmErr)
		}
		db, err = openStoreDB(dbPath, targetVersion)
	}
	if err != nil {
		return nil, err
	}
	return &Store{db: db, dbPath: dbPath}, nil
}

func openStoreDB(dbPath string, targetVersion int) (*sql.DB, error) {
	u := url.URL{Path: dbPath}
	dsn := "file:" + u.EscapedPath() + storePragmas
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open codemap sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	if err := ensureSchema(context.Background(), db, targetVersion); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func isDBDamaged(err error) bool {
	var se *moderncsqlite.Error
	if errors.As(err, &se) {
		code := se.Code() & 0xff
		if slices.Contains([]int{sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB}, code) {
			return true
		}
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "file is not a database") || strings.Contains(msg, "database disk image is malformed")
}

func removeDBFiles(dbPath string) error {
	for _, p := range []string{dbPath, dbPath + "-wal", dbPath + "-shm"} {
		if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("remove %s: %w", p, err)
		}
	}
	return nil
}

func ensureSchema(ctx context.Context, db *sql.DB, targetVersion int) error {
	var version int
	if err := db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		return fmt.Errorf("read codemap user_version: %w", err)
	}
	if version == targetVersion {
		var check string
		if err := db.QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='table' AND name='meta'`).Scan(&check); err == nil && check == "meta" {
			return nil
		}
	}
	return rebuildSchema(ctx, db, targetVersion)
}

func rebuildSchema(ctx context.Context, db *sql.DB, targetVersion int) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema rebuild: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	drops := []string{
		`DROP TABLE IF EXISTS codemap_fts`,
		`DROP TABLE IF EXISTS evidence`,
		`DROP TABLE IF EXISTS edge`,
		`DROP TABLE IF EXISTS node`,
		`DROP TABLE IF EXISTS file`,
		`DROP TABLE IF EXISTS rollup`,
		`DROP TABLE IF EXISTS layer_rule`,
		`DROP TABLE IF EXISTS meta`,
	}
	for _, stmt := range drops {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("drop codemap table: %w", err)
		}
	}
	for _, stmt := range schemaStatements {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("create codemap schema: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf(`PRAGMA user_version = %d`, targetVersion)); err != nil {
		return fmt.Errorf("set codemap user_version: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit codemap schema: %w", err)
	}
	return nil
}

// Path returns the filesystem path of the SQLite database.
func (s *Store) Path() string {
	return s.dbPath
}

// Close closes the underlying SQLite database.
func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.db.Close()
}

// Reset drops and recreates all tables while preserving user layer rules if keepUserRules is true.
func (s *Store) Reset(ctx context.Context, keepUserRules bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var saved []LayerRule
	if keepUserRules {
		if err := func() error {
			rows, err := s.db.QueryContext(ctx, `SELECT glob, layer, origin, priority FROM layer_rule WHERE origin = 'user'`)
			if err != nil {
				return nil
			}
			defer func() { _ = rows.Close() }()
			for rows.Next() {
				var r LayerRule
				if scanErr := rows.Scan(&r.Glob, &r.Layer, &r.Origin, &r.Priority); scanErr == nil {
					saved = append(saved, r)
				}
			}
			return rows.Err()
		}(); err != nil {
			return err
		}
	}
	if err := rebuildSchema(ctx, s.db, SchemaVersion); err != nil {
		return err
	}
	for _, r := range saved {
		if _, err := s.db.ExecContext(ctx,
			`INSERT OR REPLACE INTO layer_rule (glob, layer, origin, priority) VALUES (?, ?, ?, ?)`,
			r.Glob, r.Layer, string(r.Origin), r.Priority,
		); err != nil {
			return err
		}
	}
	return nil
}

// Checkpoint truncates the WAL journal while holding the store lock.
func (s *Store) Checkpoint(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`)
	return err
}

// SetMeta writes a metadata key/value pair.
func (s *Store) SetMeta(ctx context.Context, key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, value)
	return err
}

// GetMeta reads a metadata value, returning ("", false, nil) if absent.
func (s *Store) GetMeta(ctx context.Context, key string) (string, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var val string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM meta WHERE key = ?`, key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return val, true, nil
}

// FileHashes returns a map of path -> content hash for all stored files.
func (s *Store) FileHashes(ctx context.Context) (map[string]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.QueryContext(ctx, `SELECT path, hash FROM file`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]string{}
	for rows.Next() {
		var p, h string
		if err := rows.Scan(&p, &h); err != nil {
			return nil, err
		}
		out[p] = h
	}
	return out, rows.Err()
}

// ListFiles returns all indexed files ordered by path.
func (s *Store) ListFiles(ctx context.Context) ([]FileRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.QueryContext(ctx, `SELECT path, language, hash, lines, parsed, group_id, pkg FROM file ORDER BY path`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []FileRecord
	for rows.Next() {
		var f FileRecord
		var parsed int
		if err := rows.Scan(&f.Path, &f.Language, &f.Hash, &f.Lines, &parsed, &f.GroupID, &f.Pkg); err != nil {
			return nil, err
		}
		f.Parsed = parsed != 0
		out = append(out, f)
	}
	return out, rows.Err()
}

// ReplaceAllFacts atomically replaces files, nodes, edges, evidence, and FTS rows.
func (s *Store) ReplaceAllFacts(ctx context.Context, files []FileRecord, nodes []NodeRecord, edges []EdgeRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for _, stmt := range []string{
		`DELETE FROM codemap_fts`,
		`DELETE FROM evidence`,
		`DELETE FROM edge`,
		`DELETE FROM node`,
		`DELETE FROM file`,
	} {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}

	if err := insertFilesTx(ctx, tx, files); err != nil {
		return err
	}
	if err := insertNodesTx(ctx, tx, nodes, true); err != nil {
		return err
	}
	if err := insertEdgesTx(ctx, tx, edges); err != nil {
		return err
	}
	return tx.Commit()
}

// UpsertFileFacts replaces stored facts for a single file (nodes with matching path and evidence from that file).
func (s *Store) UpsertFileFacts(ctx context.Context, file FileRecord, nodes []NodeRecord, edges []EdgeRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if err := deleteFileFactsTx(ctx, tx, file.Path); err != nil {
		return err
	}
	if err := insertFilesTx(ctx, tx, []FileRecord{file}); err != nil {
		return err
	}
	if err := insertNodesTx(ctx, tx, nodes, false); err != nil {
		return err
	}
	if err := insertEdgesTx(ctx, tx, edges); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteFileFacts removes a file and its nodes and evidence. Call PruneOrphanedNodes after the last deletion.
func (s *Store) DeleteFileFacts(ctx context.Context, path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := deleteFileFactsTx(ctx, tx, path); err != nil {
		return err
	}
	return tx.Commit()
}

// PruneOrphanedNodes removes package nodes with no indexed files and outside nodes with no incoming edges.
func (s *Store) PruneOrphanedNodes(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := pruneOrphanedNodesTx(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

func deleteFileFactsTx(ctx context.Context, tx *sql.Tx, path string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM codemap_fts WHERE node_id IN (SELECT id FROM node WHERE path = ?)`, path); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE edge SET count = (SELECT COUNT(*) FROM evidence WHERE evidence.edge_id = edge.id AND evidence.file_path != ?1)
		WHERE id IN (SELECT edge_id FROM evidence WHERE file_path = ?1)
	`, path); err != nil {
		return err
	}
	// Edges left without evidence go first; their evidence rows cascade.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM edge WHERE id IN (SELECT edge_id FROM evidence WHERE file_path = ?) AND count = 0
	`, path); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM evidence WHERE file_path = ?`, path); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM node WHERE path = ?`, path); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM file WHERE path = ?`, path); err != nil {
		return err
	}
	return nil
}

func pruneOrphanedNodesTx(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM codemap_fts WHERE node_id IN (
			SELECT id FROM node WHERE kind = 'package' AND pkg NOT IN (SELECT DISTINCT pkg FROM file WHERE pkg != '')
		)`); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM node WHERE kind = 'package' AND pkg NOT IN (SELECT DISTINCT pkg FROM file WHERE pkg != '')
	`); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM codemap_fts WHERE node_id IN (
			SELECT id FROM node WHERE kind = 'outside' AND id NOT IN (SELECT DISTINCT to_id FROM edge WHERE kind = 'outside')
		)`); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM node WHERE kind = 'outside' AND id NOT IN (SELECT DISTINCT to_id FROM edge WHERE kind = 'outside')
	`); err != nil {
		return err
	}
	return nil
}

func insertFilesTx(ctx context.Context, tx *sql.Tx, files []FileRecord) error {
	stmt, err := tx.PrepareContext(ctx,
		`INSERT OR REPLACE INTO file (path, language, hash, lines, parsed, group_id, pkg) VALUES (?, ?, ?, ?, ?, ?, ?)`,
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, f := range files {
		parsed := 0
		if f.Parsed {
			parsed = 1
		}
		if _, err := stmt.ExecContext(ctx, f.Path, f.Language, f.Hash, f.Lines, parsed, f.GroupID, f.Pkg); err != nil {
			return err
		}
	}
	return nil
}

func insertNodesTx(ctx context.Context, tx *sql.Tx, nodes []NodeRecord, freshFTS bool) error {
	if len(nodes) == 0 {
		return nil
	}
	// Deduplicate by ID (last write wins, matching INSERT OR REPLACE semantics) so
	// codemap_fts never receives duplicate rows for the same node_id.
	dedupIdx := make(map[string]int, len(nodes))
	dedup := make([]NodeRecord, 0, len(nodes))
	for _, n := range nodes {
		if idx, ok := dedupIdx[n.ID]; ok {
			dedup[idx] = n
		} else {
			dedupIdx[n.ID] = len(dedup)
			dedup = append(dedup, n)
		}
	}

	if !freshFTS {
		// Batch-remove any pre-existing FTS rows for these node IDs in chunks so we avoid O(N) full scans.
		const chunk = 400
		for i := 0; i < len(dedup); i += chunk {
			end := i + chunk
			if end > len(dedup) {
				end = len(dedup)
			}
			placeholders := strings.TrimSuffix(strings.Repeat("?,", end-i), ",")
			args := make([]any, 0, end-i)
			for _, n := range dedup[i:end] {
				args = append(args, n.ID)
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM codemap_fts WHERE node_id IN (`+placeholders+`)`, args...); err != nil { //nolint:gosec // placeholders are literal "?" tokens
				return err
			}
		}
	}

	nodeStmt, err := tx.PrepareContext(ctx,
		`INSERT OR REPLACE INTO node (id, kind, name, path, line_start, line_end, precision, source, pkg, group_id, layer, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	)
	if err != nil {
		return err
	}
	defer func() { _ = nodeStmt.Close() }()

	ftsStmt, err := tx.PrepareContext(ctx, `INSERT INTO codemap_fts (node_id, kind, name, path, pkg) VALUES (?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer func() { _ = ftsStmt.Close() }()

	for _, n := range dedup {
		prec := string(n.Precision)
		if prec == "" {
			prec = string(PrecisionResolved)
		}
		meta := n.MetaJSON
		if meta == "" {
			meta = "{}"
		}
		if _, err := nodeStmt.ExecContext(ctx,
			n.ID, string(n.Kind), n.Name, n.Path, n.LineStart, n.LineEnd,
			prec, n.Source, n.Pkg, n.GroupID, n.Layer, meta,
		); err != nil {
			return err
		}
		if _, err := ftsStmt.ExecContext(ctx, n.ID, string(n.Kind), n.Name, n.Path, n.Pkg); err != nil {
			return err
		}
	}
	return nil
}

func insertEdgesTx(ctx context.Context, tx *sql.Tx, edges []EdgeRecord) error {
	upsertStmt, err := tx.PrepareContext(ctx, `
		INSERT INTO edge (kind, from_id, to_id, count, precision, source)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(kind, from_id, to_id) DO UPDATE SET
			count = edge.count + excluded.count,
			precision = CASE WHEN edge.precision = 'resolved' OR excluded.precision = 'resolved' THEN 'resolved' ELSE excluded.precision END
		RETURNING id
	`)
	if err != nil {
		return err
	}
	defer func() { _ = upsertStmt.Close() }()

	type pendingEvidence struct {
		edgeID int64
		ev     EvidenceRecord
	}
	var allEvidence []pendingEvidence

	for _, e := range edges {
		cnt := e.Count
		if cnt <= 0 {
			cnt = max(1, len(e.Evidence))
		}
		prec := string(e.Precision)
		if prec == "" {
			prec = string(PrecisionResolved)
		}
		var edgeID int64
		if err := upsertStmt.QueryRowContext(ctx, string(e.Kind), e.FromID, e.ToID, cnt, prec, e.Source).Scan(&edgeID); err != nil {
			return err
		}
		for _, ev := range e.Evidence {
			allEvidence = append(allEvidence, pendingEvidence{edgeID: edgeID, ev: ev})
		}
	}

	const evBatchSize = 100
	for start := 0; start < len(allEvidence); start += evBatchSize {
		end := min(start+evBatchSize, len(allEvidence))
		batch := allEvidence[start:end]
		var sb strings.Builder
		sb.WriteString(`INSERT INTO evidence (edge_id, file_path, line, detail) VALUES `)
		args := make([]any, 0, len(batch)*4)
		for i, item := range batch {
			if i > 0 {
				sb.WriteString(",")
			}
			sb.WriteString("(?,?,?,?)")
			args = append(args, item.edgeID, item.ev.FilePath, item.ev.Line, item.ev.Detail)
		}
		if _, err := tx.ExecContext(ctx, sb.String(), args...); err != nil {
			return err
		}
	}
	return nil
}

// GetNodesByIDs batch-fetches nodes matching ids in chunked IN queries to avoid N+1 lookups.
func (s *Store) GetNodesByIDs(ctx context.Context, ids []string) (map[string]NodeRecord, error) {
	out := make(map[string]NodeRecord, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	unique := make([]string, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		unique = append(unique, id)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	const chunkSize = 400
	for start := 0; start < len(unique); start += chunkSize {
		end := min(start+chunkSize, len(unique))
		if err := s.queryNodesByIDsChunkLocked(ctx, unique[start:end], out); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Store) queryNodesByIDsChunkLocked(ctx context.Context, chunk []string, out map[string]NodeRecord) error {
	placeholders := strings.Repeat("?,", len(chunk))
	placeholders = placeholders[:len(placeholders)-1]
	args := make([]any, len(chunk))
	for i, id := range chunk {
		args[i] = id
	}
	// placeholders contains only literal "?,..." markers bound to parameterized args.
	query := `SELECT id, kind, name, path, line_start, line_end, precision, source, pkg, group_id, layer, meta_json
		 FROM node WHERE id IN (` + placeholders + `)` // #nosec G202 -- placeholder list contains only "?" literals
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var n NodeRecord
		var kind, prec string
		if err := rows.Scan(&n.ID, &kind, &n.Name, &n.Path, &n.LineStart, &n.LineEnd, &prec, &n.Source, &n.Pkg, &n.GroupID, &n.Layer, &n.MetaJSON); err != nil {
			return err
		}
		n.Kind = NodeKind(kind)
		n.Precision = Precision(prec)
		out[n.ID] = n
	}
	return rows.Err()
}

// ReplaceRollups replaces all stored rollup rows atomically.
func (s *Store) ReplaceRollups(ctx context.Context, rollups []RollupRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `DELETE FROM rollup`); err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx,
		`INSERT OR REPLACE INTO rollup (scope, from_id, to_id, kind, count, upward) VALUES (?, ?, ?, ?, ?, ?)`,
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, r := range rollups {
		up := 0
		if r.Upward {
			up = 1
		}
		if _, err := stmt.ExecContext(ctx, r.Scope, r.FromID, r.ToID, string(r.Kind), r.Count, up); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ListRollups returns rollup rows for a scope ("group" or "layer").
func (s *Store) ListRollups(ctx context.Context, scope string) ([]RollupRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.QueryContext(ctx,
		`SELECT scope, from_id, to_id, kind, count, upward FROM rollup WHERE scope = ? ORDER BY count DESC, from_id, to_id`,
		scope,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []RollupRecord
	for rows.Next() {
		var r RollupRecord
		var kind string
		var up int
		if err := rows.Scan(&r.Scope, &r.FromID, &r.ToID, &kind, &r.Count, &up); err != nil {
			return nil, err
		}
		r.Kind = EdgeKind(kind)
		r.Upward = up != 0
		out = append(out, r)
	}
	return out, rows.Err()
}

// ReplaceLayerRules replaces rules for a given origin ('default' or 'user').
func (s *Store) ReplaceLayerRules(ctx context.Context, origin LayerRuleOrigin, rules []LayerRule) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `DELETE FROM layer_rule WHERE origin = ?`, string(origin)); err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx,
		`INSERT OR REPLACE INTO layer_rule (glob, layer, origin, priority) VALUES (?, ?, ?, ?)`,
	)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for _, r := range rules {
		if _, err := stmt.ExecContext(ctx, r.Glob, r.Layer, string(origin), r.Priority); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// UpsertLayerRule inserts or updates a single layer rule.
func (s *Store) UpsertLayerRule(ctx context.Context, rule LayerRule) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.ExecContext(ctx,
		`INSERT OR REPLACE INTO layer_rule (glob, layer, origin, priority) VALUES (?, ?, ?, ?)`,
		rule.Glob, rule.Layer, string(rule.Origin), rule.Priority,
	)
	return err
}

// ListLayerRules returns all layer rules, user rules first, then by priority descending.
func (s *Store) ListLayerRules(ctx context.Context) ([]LayerRule, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.QueryContext(ctx, `
		SELECT glob, layer, origin, priority
		FROM layer_rule
		ORDER BY CASE WHEN origin = 'user' THEN 0 ELSE 1 END, priority DESC, length(glob) DESC, glob ASC
	`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []LayerRule
	for rows.Next() {
		var r LayerRule
		var origin string
		if err := rows.Scan(&r.Glob, &r.Layer, &origin, &r.Priority); err != nil {
			return nil, err
		}
		r.Origin = LayerRuleOrigin(origin)
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetNode fetches one node by ID.
func (s *Store) GetNode(ctx context.Context, id string) (NodeRecord, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var n NodeRecord
	var kind, prec string
	err := s.db.QueryRowContext(ctx,
		`SELECT id, kind, name, path, line_start, line_end, precision, source, pkg, group_id, layer, meta_json FROM node WHERE id = ?`,
		id,
	).Scan(&n.ID, &kind, &n.Name, &n.Path, &n.LineStart, &n.LineEnd, &prec, &n.Source, &n.Pkg, &n.GroupID, &n.Layer, &n.MetaJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return NodeRecord{}, false, nil
	}
	if err != nil {
		return NodeRecord{}, false, err
	}
	n.Kind = NodeKind(kind)
	n.Precision = Precision(prec)
	return n, true, nil
}

// ListNodes returns nodes filtered optionally by kind, groupID, or pkg.
func (s *Store) ListNodes(ctx context.Context, kind NodeKind, groupID, pkg string) ([]NodeRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var where []string
	var args []any
	if kind != "" {
		where = append(where, `kind = ?`)
		args = append(args, string(kind))
	}
	if groupID != "" {
		where = append(where, `group_id = ?`)
		args = append(args, groupID)
	}
	if pkg != "" {
		where = append(where, `pkg = ?`)
		args = append(args, pkg)
	}
	query := `SELECT id, kind, name, path, line_start, line_end, precision, source, pkg, group_id, layer, meta_json FROM node`
	if len(where) > 0 {
		query += ` WHERE ` + strings.Join(where, ` AND `) //nolint:gosec // where clauses are static parameterized predicates
	}
	query += ` ORDER BY id`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []NodeRecord
	for rows.Next() {
		var n NodeRecord
		var k, prec string
		if err := rows.Scan(&n.ID, &k, &n.Name, &n.Path, &n.LineStart, &n.LineEnd, &prec, &n.Source, &n.Pkg, &n.GroupID, &n.Layer, &n.MetaJSON); err != nil {
			return nil, err
		}
		n.Kind = NodeKind(k)
		n.Precision = Precision(prec)
		out = append(out, n)
	}
	return out, rows.Err()
}

// ListEdges returns all edges optionally filtered by fromID, toID, or kind, including their evidence.
func (s *Store) ListEdges(ctx context.Context, fromID, toID string, kind EdgeKind) ([]EdgeRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var where []string
	var args []any
	if fromID != "" {
		where = append(where, `from_id = ?`)
		args = append(args, fromID)
	}
	if toID != "" {
		where = append(where, `to_id = ?`)
		args = append(args, toID)
	}
	if kind != "" {
		where = append(where, `kind = ?`)
		args = append(args, string(kind))
	}
	query := `SELECT id, kind, from_id, to_id, count, precision, source FROM edge`
	if len(where) > 0 {
		query += ` WHERE ` + strings.Join(where, ` AND `) //nolint:gosec // where clauses are static parameterized predicates
	}
	query += ` ORDER BY count DESC, id ASC`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var edges []EdgeRecord
	edgeIndex := map[int64]int{}
	for rows.Next() {
		var e EdgeRecord
		var k, prec string
		if err := rows.Scan(&e.ID, &k, &e.FromID, &e.ToID, &e.Count, &prec, &e.Source); err != nil {
			return nil, err
		}
		e.Kind = EdgeKind(k)
		e.Precision = Precision(prec)
		edgeIndex[e.ID] = len(edges)
		edges = append(edges, e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(edges) == 0 {
		return edges, nil
	}

	// Fetch evidence in chunks to stay well below SQLite's bind parameter limit.
	const chunkSize = 400
	for start := 0; start < len(edges); start += chunkSize {
		end := min(start+chunkSize, len(edges))
		placeholders := make([]string, end-start)
		evArgs := make([]any, end-start)
		for i := start; i < end; i++ {
			placeholders[i-start] = "?"
			evArgs[i-start] = edges[i].ID
		}
		if err := func() error {
			evRows, err := s.db.QueryContext(ctx,
				`SELECT edge_id, file_path, line, detail FROM evidence WHERE edge_id IN (`+strings.Join(placeholders, ",")+`) ORDER BY id`, //nolint:gosec // placeholders are literal "?" tokens
				evArgs...,
			)
			if err != nil {
				return err
			}
			defer func() { _ = evRows.Close() }()
			for evRows.Next() {
				var eid int64
				var ev EvidenceRecord
				if err := evRows.Scan(&eid, &ev.FilePath, &ev.Line, &ev.Detail); err != nil {
					return err
				}
				if idx, ok := edgeIndex[eid]; ok {
					edges[idx].Evidence = append(edges[idx].Evidence, ev)
				}
			}
			return evRows.Err()
		}(); err != nil {
			return nil, err
		}
	}
	return edges, nil
}

// UpdateNodeLayers bulk-updates the layer column on nodes matching each groupID.
func (s *Store) UpdateNodeLayers(ctx context.Context, groupLayers map[string]string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	stmt, err := tx.PrepareContext(ctx, `UPDATE node SET layer = ? WHERE group_id = ?`)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()
	for grp, layer := range groupLayers {
		if _, err := stmt.ExecContext(ctx, layer, grp); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Search runs an FTS5 ranked search over nodes (tables, queries, routes, symbols, files, packages).
func (s *Store) Search(ctx context.Context, rawQuery string, limit int) ([]SearchHit, error) {
	q := strings.TrimSpace(rawQuery)
	if q == "" {
		return []SearchHit{}, nil
	}
	if limit <= 0 {
		limit = 30
	}
	ftsQuery := buildFTSQuery(q)

	s.mu.Lock()
	defer s.mu.Unlock()

	rows, err := s.db.QueryContext(ctx, `
		SELECT n.id, n.kind, n.name, n.path, n.line_start, n.pkg, n.group_id, n.layer, bm25(codemap_fts) AS score
		FROM codemap_fts f
		JOIN node n ON n.id = f.node_id
		WHERE codemap_fts MATCH ?
		ORDER BY score ASC, length(n.name) ASC, n.name ASC
		LIMIT ?
	`, ftsQuery, limit)
	if err != nil {
		// Fallback to substring LIKE search if FTS query syntax is rejected.
		return s.searchFallbackLocked(ctx, q, limit)
	}
	defer func() { _ = rows.Close() }()
	var hits []SearchHit
	for rows.Next() {
		var h SearchHit
		var kind string
		if err := rows.Scan(&h.NodeID, &kind, &h.Name, &h.Path, &h.LineStart, &h.Pkg, &h.GroupID, &h.Layer, &h.Rank); err != nil {
			return nil, err
		}
		h.Kind = NodeKind(kind)
		hits = append(hits, h)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(hits) == 0 {
		return s.searchFallbackLocked(ctx, q, limit)
	}
	return hits, nil
}

func (s *Store) searchFallbackLocked(ctx context.Context, q string, limit int) ([]SearchHit, error) {
	like := "%" + strings.ToLower(q) + "%"
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, kind, name, path, line_start, pkg, group_id, layer
		FROM node
		WHERE lower(name) LIKE ? OR lower(path) LIKE ? OR lower(pkg) LIKE ?
		ORDER BY CASE WHEN lower(name) = lower(?) THEN 0 WHEN lower(name) LIKE lower(?) THEN 1 ELSE 2 END, length(name) ASC, name ASC
		LIMIT ?
	`, like, like, like, q, strings.ToLower(q)+"%", limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var hits []SearchHit
	for rows.Next() {
		var h SearchHit
		var kind string
		if err := rows.Scan(&h.NodeID, &kind, &h.Name, &h.Path, &h.LineStart, &h.Pkg, &h.GroupID, &h.Layer); err != nil {
			return nil, err
		}
		h.Kind = NodeKind(kind)
		hits = append(hits, h)
	}
	return hits, rows.Err()
}

func buildFTSQuery(raw string) string {
	fields := strings.Fields(raw)
	terms := make([]string, 0, len(fields))
	for _, f := range fields {
		clean := strings.ReplaceAll(f, `"`, "")
		if clean == "" {
			continue
		}
		terms = append(terms, `"`+clean+`"*`)
	}
	if len(terms) == 0 {
		return `""`
	}
	return strings.Join(terms, " AND ")
}
