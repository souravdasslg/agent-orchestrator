// Fork addition (Map): sqlc query file parser extracting -- name:, verb, and target tables.
package rules

import (
	"regexp"
	"sort"
	"strings"
)

// SQLCQuery describes one named sqlc query and the table it reads or writes.
type SQLCQuery struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"` // ":one", ":many", ":exec", etc.
	Verb     string `json:"verb"` // SELECT, INSERT, UPDATE, DELETE
	IsWrite  bool   `json:"isWrite"`
	Table    string `json:"table"`
	FilePath string `json:"filePath"`
	Line     int    `json:"line"`
}

var (
	sqlcNameRe   = regexp.MustCompile(`^\s*--\s*name:\s*([A-Za-z_][A-Za-z0-9_]*)\s+(:[a-z]+)`)
	sqlVerbRe    = regexp.MustCompile(`(?i)\b(SELECT|INSERT|UPDATE|DELETE)\b`)
	insertTblRe  = regexp.MustCompile(`(?i)\bINSERT\s+(?:OR\s+[A-Z]+\s+)?INTO\s+["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	updateTblRe  = regexp.MustCompile(`(?i)\bUPDATE\s+(?:OR\s+[A-Z]+\s+)?["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	deleteTblRe  = regexp.MustCompile(`(?i)\bDELETE\s+FROM\s+["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
	fromTblRe    = regexp.MustCompile(`(?i)\bFROM\s+["'` + "`" + `]?([A-Za-z_][A-Za-z0-9_]*)["'` + "`" + `]?`)
)

// ExtractSQLCQueries scans sqlc query files for named queries, verbs, and target tables.
func ExtractSQLCQueries(files map[string][]byte) []SQLCQuery {
	paths := make([]string, 0, len(files))
	for p := range files {
		paths = append(paths, p)
	}
	sort.Strings(paths)

	var out []SQLCQuery
	for _, relPath := range paths {
		lines := strings.Split(string(files[relPath]), "\n")
		for i := 0; i < len(lines); i++ {
			m := sqlcNameRe.FindStringSubmatch(lines[i])
			if m == nil {
				continue
			}
			qName := m[1]
			qKind := m[2]
			lineNum := i + 1

			// Collect SQL body until next -- name: or semicolon end.
			var body strings.Builder
			for j := i + 1; j < len(lines); j++ {
				if sqlcNameRe.MatchString(lines[j]) {
					break
				}
				clean := stripSQLComment(lines[j])
				if clean != "" {
					body.WriteString(clean)
					body.WriteByte(' ')
				}
				if strings.Contains(clean, ";") {
					break
				}
			}
			sqlBody := body.String()
			verb, table := parseSQLVerbAndTable(sqlBody)
			if verb == "" {
				continue
			}
			out = append(out, SQLCQuery{
				Name:     qName,
				Kind:     qKind,
				Verb:     verb,
				IsWrite:  verb == "INSERT" || verb == "UPDATE" || verb == "DELETE",
				Table:    strings.ToLower(table),
				FilePath: relPath,
				Line:     lineNum,
			})
		}
	}
	return out
}

func parseSQLVerbAndTable(sqlBody string) (verb, table string) {
	// For CTEs (WITH ... AS (...)), check INSERT/UPDATE/DELETE first, then SELECT FROM.
	if m := insertTblRe.FindStringSubmatch(sqlBody); m != nil {
		return "INSERT", m[1]
	}
	if m := updateTblRe.FindStringSubmatch(sqlBody); m != nil {
		return "UPDATE", m[1]
	}
	if m := deleteTblRe.FindStringSubmatch(sqlBody); m != nil {
		return "DELETE", m[1]
	}
	if vm := sqlVerbRe.FindStringSubmatch(sqlBody); vm != nil {
		verb = strings.ToUpper(vm[1])
	}
	if fm := fromTblRe.FindStringSubmatch(sqlBody); fm != nil {
		table = fm[1]
	}
	return verb, table
}
