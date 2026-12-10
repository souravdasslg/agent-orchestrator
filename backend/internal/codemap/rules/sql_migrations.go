// Fork addition (Map): goose and plain SQL migration parser for table and column facts.
package rules

import (
	"regexp"
	"sort"
	"strings"
)

// TableSchema describes one SQL table discovered across migrations.
type TableSchema struct {
	Name         string   `json:"name"`
	FilePath     string   `json:"filePath"`
	Line         int      `json:"line"`
	Columns      []string `json:"columns"`
	AddedColumns int      `json:"addedColumns"`
}

var (
	createTableRe = regexp.MustCompile(`(?i)^\s*CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	dropTableRe   = regexp.MustCompile(`(?i)^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	renameTableRe = regexp.MustCompile(`(?i)^\s*ALTER\s+TABLE\s+["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?\s+RENAME\s+TO\s+["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	alterTableRe  = regexp.MustCompile(`(?i)^\s*ALTER\s+TABLE\s+["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?\s+ADD\s+(?:COLUMN\s+)?["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	columnDefRe   = regexp.MustCompile(`^\s*["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?\s+[A-Za-z]`)
)

// ExtractSQLMigrations parses CREATE TABLE and ALTER TABLE ... ADD COLUMN statements from SQL files.
// Files should be supplied in chronological order (e.g., sorted by path).
func ExtractSQLMigrations(files map[string][]byte) []TableSchema {
	paths := make([]string, 0, len(files))
	for p := range files {
		paths = append(paths, p)
	}
	sort.Strings(paths)

	tables := map[string]*TableSchema{}
	colSeen := map[string]map[string]bool{}

	for _, relPath := range paths {
		if strings.Contains(relPath, "/queries/") {
			continue
		}
		lines := strings.Split(string(files[relPath]), "\n")
		var inTable string
		parenDepth := 0

		for idx, rawLine := range lines {
			lineNum := idx + 1
			trimmed := strings.TrimSpace(rawLine)
			// Stop at goose Down section.
			if strings.HasPrefix(strings.ToLower(trimmed), "-- +goose down") {
				break
			}
			// Strip inline SQL comment.
			noComment := stripSQLComment(trimmed)
			if noComment == "" {
				continue
			}

			if inTable != "" {
				if parenDepth == 1 {
					if col := extractColumnName(noComment); col != "" {
						if !colSeen[inTable][col] {
							colSeen[inTable][col] = true
							tables[inTable].Columns = append(tables[inTable].Columns, col)
						}
					}
				}
				parenDepth += strings.Count(noComment, "(") - strings.Count(noComment, ")")
				if parenDepth <= 0 {
					inTable = ""
					parenDepth = 0
				}
				continue
			}

			if m := dropTableRe.FindStringSubmatch(noComment); m != nil {
				name := strings.ToLower(m[1])
				delete(tables, name)
				delete(colSeen, name)
				continue
			}

			if m := renameTableRe.FindStringSubmatch(noComment); m != nil {
				oldName := strings.ToLower(m[1])
				newName := strings.ToLower(m[2])
				if oldTbl, ok := tables[oldName]; ok {
					oldTbl.Name = newName
					tables[newName] = oldTbl
					colSeen[newName] = colSeen[oldName]
					delete(tables, oldName)
					delete(colSeen, oldName)
				}
				continue
			}

			if m := createTableRe.FindStringSubmatch(noComment); m != nil {
				name := strings.ToLower(m[1])
				if strings.HasPrefix(name, "sqlite_") || strings.Contains(strings.ToUpper(noComment), "CREATE TEMP TABLE") || strings.Contains(strings.ToUpper(noComment), "CREATE TEMPORARY TABLE") {
					continue
				}
				if _, exists := tables[name]; !exists {
					tables[name] = &TableSchema{
						Name:     name,
						FilePath: relPath,
						Line:     lineNum,
					}
					colSeen[name] = map[string]bool{}
				}
				openCount := strings.Count(noComment, "(")
				closeCount := strings.Count(noComment, ")")
				if openCount > closeCount {
					inTable = name
					parenDepth = openCount - closeCount
				}
				continue
			}

			if m := alterTableRe.FindStringSubmatch(noComment); m != nil {
				name := strings.ToLower(m[1])
				col := strings.ToLower(m[2])
				tbl, exists := tables[name]
				if !exists {
					tbl = &TableSchema{Name: name, FilePath: relPath, Line: lineNum}
					tables[name] = tbl
					colSeen[name] = map[string]bool{}
				}
				if !colSeen[name][col] {
					colSeen[name][col] = true
					tbl.Columns = append(tbl.Columns, col)
					tbl.AddedColumns++
				}
			}
		}
	}

	out := make([]TableSchema, 0, len(tables))
	for _, t := range tables {
		out = append(out, *t)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func stripSQLComment(line string) string {
	if idx := strings.Index(line, "--"); idx >= 0 {
		line = line[:idx]
	}
	return strings.TrimSpace(line)
}

func extractColumnName(line string) string {
	upper := strings.ToUpper(strings.TrimSpace(line))
	for _, kw := range []string{"PRIMARY ", "FOREIGN ", "UNIQUE", "CHECK", "CONSTRAINT", ")", "USING "} {
		if strings.HasPrefix(upper, kw) {
			return ""
		}
	}
	m := columnDefRe.FindStringSubmatch(line)
	if m == nil {
		return ""
	}
	col := strings.ToLower(m[1])
	switch col {
	case "primary", "foreign", "unique", "check", "constraint", "index", "key":
		return ""
	}
	return col
}
