// Fork addition (Map): shared extraction intermediate representation for all language packs.
package registry

import (
	"sort"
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
	Path     string
	Language string
	Package  string
	Module   string
	Lines    int
	Symbols  []ExtractedSymbol
	Imports  []ExtractedImport
	Calls    []ExtractedCall
	ParseErr string
}

var (
	extToLang = map[string]string{}
	packs     = map[string]LanguagePack{}
)

// IntraModuleEdge represents a syntactic file-to-file reference emitted by a language pack after extraction.
type IntraModuleEdge struct {
	Language string
	FromFile string
	ToFile   string
	Line     int
	Symbol   string
}

// FileExtractor extracts AST facts for one language within a single repo scan/build.
type FileExtractor interface {
	ExtractFile(relPath string, src []byte) (ExtractedFile, error)
}

// FileExtractorFunc adapts a plain function to FileExtractor.
type FileExtractorFunc func(relPath string, src []byte) (ExtractedFile, error)

// ExtractFile implements FileExtractor.
func (f FileExtractorFunc) ExtractFile(relPath string, src []byte) (ExtractedFile, error) {
	return f(relPath, src)
}

// LanguagePack describes a pluggable language pack registered from lang/<lang>/.
type LanguagePack struct {
	Name             string
	DisplayName      string
	Extensions       []string
	TestSuffixes     []string
	MarkerFile       string
	TestCommand      string
	NewExtractor     func(root string, allPaths []string) FileExtractor
	PostExtractEdges func(files []ExtractedFile) []IntraModuleEdge
}

// RegisterPack registers one pluggable language pack along with its extensions.
func RegisterPack(pack LanguagePack) {
	mu.Lock()
	defer mu.Unlock()
	name := strings.ToLower(strings.TrimSpace(pack.Name))
	if name == "" {
		return
	}
	pack.Name = name
	packs[name] = pack
	for _, ext := range pack.Extensions {
		extToLang[strings.ToLower(ext)] = name
	}
}

// RegisteredPacks returns all registered language packs sorted by Name.
func RegisteredPacks() []LanguagePack {
	mu.RLock()
	defer mu.RUnlock()
	out := make([]LanguagePack, 0, len(packs))
	for _, p := range packs {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// DisplayName returns the registered display label for lang, or "" if unknown.
func DisplayName(lang string) string {
	mu.RLock()
	defer mu.RUnlock()
	if p, ok := packs[strings.ToLower(lang)]; ok {
		return p.DisplayName
	}
	return ""
}

// HasLanguageTestSuffix reports whether a lowercase basename matches any registered pack's test suffix.
func HasLanguageTestSuffix(lowerBase string) bool {
	mu.RLock()
	defer mu.RUnlock()
	for _, p := range packs {
		for _, suffix := range p.TestSuffixes {
			if strings.HasSuffix(lowerBase, suffix) {
				return true
			}
		}
	}
	return false
}

// NewPackExtractors constructs per-build extractors for every registered language pack.
func NewPackExtractors(root string, allPaths []string) map[string]FileExtractor {
	registered := RegisteredPacks()
	out := make(map[string]FileExtractor, len(registered))
	for _, p := range registered {
		if p.NewExtractor != nil {
			out[p.Name] = p.NewExtractor(root, allPaths)
		}
	}
	return out
}

// CollectPostExtractEdges runs every registered pack's optional post-extraction edge pass.
func CollectPostExtractEdges(files []ExtractedFile) []IntraModuleEdge {
	var out []IntraModuleEdge
	for _, p := range RegisteredPacks() {
		if p.PostExtractEdges != nil {
			out = append(out, p.PostExtractEdges(files)...)
		}
	}
	return out
}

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
