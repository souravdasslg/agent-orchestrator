// Fork addition (Map): shared extraction intermediate representation for all language packs.
package registry

import (
	"strings"
)

// ExtractedSymbol describes a function, method, class, type, or interface declaration.
type ExtractedSymbol struct {
	Name      string
	Kind      string // "func", "method", "type", "interface", "class", "component"
	Receiver  string // optional enclosing type/class/receiver name
	Signature string
	LineStart int
	LineEnd   int
	Exported  bool
}

// ExtractedImport describes one import/require/export-from statement in a source file.
type ExtractedImport struct {
	RawPath   string
	Alias     string
	Line      int
	External  bool
	Resolved  string // repo-relative target file or package path when known
	Precision string // "resolved" or "syntactic"
}

// ExtractedCall describes one call site inside a file/symbol.
type ExtractedCall struct {
	CallerSymbol string // enclosing symbol name (e.g., "Service.ApprovePlan") or "" for top-level
	CalleeName   string // function or method name (e.g., "ApproveCrewJob")
	Qualifier    string // receiver or import alias (e.g., "apierr", "s.store", "apiClient")
	TargetPkg    string // resolved target package/file when known from import alias
	Line         int
	Precision    string // "resolved" or "syntactic"
	FirstArg     string // first string literal argument if present (useful for routes/IPC)
}

// ExtractedFile holds all AST facts extracted from one source file.
type ExtractedFile struct {
	Path      string
	Language  string
	Package   string
	Module    string
	Lines     int
	Symbols   []ExtractedSymbol
	Imports   []ExtractedImport
	Calls     []ExtractedCall
	ParseErr  string
}

var extToLang = map[string]string{}

// RegisterExtensions associates file extensions (e.g., ".ts") with a registered language name.
func RegisterExtensions(lang string, exts ...string) {
	mu.Lock()
	defer mu.Unlock()
	for _, ext := range exts {
		extToLang[strings.ToLower(ext)] = lang
	}
}

// LanguageForExtension returns the registered grammar language name for ext, if any.
func LanguageForExtension(ext string) (string, bool) {
	mu.RLock()
	defer mu.RUnlock()
	lang, ok := extToLang[strings.ToLower(ext)]
	return lang, ok
}
