// Fork addition (Map): Dart AST extractor using gotreesitter and pubspec.yaml package resolution.
package dart

import (
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"

	"github.com/odvcencio/gotreesitter"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

var parserPool = sync.Pool{New: func() any { return gotreesitter.NewParser(Language()) }}

// Resolver maps Dart package:<name>/... and relative imports to repo-relative files.
type Resolver struct {
	root        string
	packages    map[string]string // packageName -> repo-relative root dir (containing lib/)
	knownFiles  map[string]bool
}

// NewResolver scans pubspec.yaml files in root and indexes known Dart files.
func NewResolver(root string, repoFiles []string) *Resolver {
	r := &Resolver{
		root:       root,
		packages:   map[string]string{},
		knownFiles: make(map[string]bool, len(repoFiles)),
	}
	for _, f := range repoFiles {
		r.knownFiles[filepath.ToSlash(f)] = true
	}
	r.loadPubspecs()
	return r
}

func (r *Resolver) loadPubspecs() {
	candidates := []string{"pubspec.yaml"}
	for _, parent := range []string{"packages", "apps", "app", "mobile"} {
		entries, err := os.ReadDir(filepath.Join(r.root, parent))
		if err != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() {
				candidates = append(candidates, path.Join(parent, e.Name(), "pubspec.yaml"))
			}
		}
	}
	for _, rel := range candidates {
		raw, err := os.ReadFile(filepath.Join(r.root, filepath.FromSlash(rel)))
		if err != nil {
			continue
		}
		name := parsePubspecName(string(raw))
		if name == "" {
			continue
		}
		dir := path.Dir(rel)
		if dir == "." {
			dir = ""
		}
		r.packages[name] = dir
	}
}

func parsePubspecName(content string) string {
	for _, line := range strings.Split(content, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#") {
			continue
		}
		if strings.HasPrefix(trimmed, "name:") {
			val := strings.TrimSpace(strings.TrimPrefix(trimmed, "name:"))
			val = strings.Trim(val, `"'`)
			if idx := strings.IndexAny(val, " \t#"); idx >= 0 {
				val = val[:idx]
			}
			return val
		}
	}
	return ""
}

// Resolve resolves a Dart import URI from fromRelFile.
func (r *Resolver) Resolve(fromRelFile, uri string) (string, bool) {
	uri = strings.TrimSpace(uri)
	if uri == "" || strings.HasPrefix(uri, "dart:") {
		return "", true
	}
	if strings.HasPrefix(uri, "package:") {
		rest := strings.TrimPrefix(uri, "package:")
		slash := strings.IndexByte(rest, '/')
		if slash <= 0 {
			return "", true
		}
		pkgName := rest[:slash]
		subPath := rest[slash+1:]
		pkgDir, ok := r.packages[pkgName]
		if !ok {
			return "", true
		}
		joined := path.Clean(path.Join(pkgDir, "lib", subPath))
		return joined, false
	}
	// Relative import
	baseDir := path.Dir(filepath.ToSlash(fromRelFile))
	joined := path.Clean(path.Join(baseDir, uri))
	return joined, false
}

// ExtractFile parses one Dart source file using gotreesitter.
func ExtractFile(relPath string, src []byte, resolver *Resolver) (registry.ExtractedFile, error) {
	slashPath := filepath.ToSlash(relPath)
	res := registry.ExtractedFile{
		Path:     slashPath,
		Language: "dart",
		Package:  path.Dir(slashPath),
		Lines:    countLines(src),
	}

	p := parserPool.Get().(*gotreesitter.Parser)
	defer parserPool.Put(p)

	lang := Language()
	tree, err := p.Parse(src)
	if err != nil {
		res.ParseErr = err.Error()
		return res, err
	}
	if tree == nil || tree.RootNode() == nil {
		return res, nil
	}
	defer tree.Release()

	walkDart(tree.RootNode(), lang, src, slashPath, resolver, &res, "", "")
	return res, nil
}

func walkDart(
	n *gotreesitter.Node,
	lang *gotreesitter.Language,
	src []byte,
	relPath string,
	resolver *Resolver,
	res *registry.ExtractedFile,
	enclosingClass string,
	enclosingSym string,
) {
	if n == nil {
		return
	}
	nt := n.Type(lang)
	nextClass := enclosingClass
	nextSym := enclosingSym

	switch nt {
	case "import_or_export", "library_import", "import_specification":
		if uri := findFirstStringLiteral(n, lang, src); uri != "" {
			line := int(n.StartPoint().Row) + 1
			resolved, external := "", true
			if resolver != nil {
				resolved, external = resolver.Resolve(relPath, uri)
			}
			// Avoid duplicating if parent node already captured the same import line.
			if !hasImportAtLine(res.Imports, uri, line) {
				res.Imports = append(res.Imports, registry.ExtractedImport{
					RawPath:   uri,
					Line:      line,
					External:  external,
					Resolved:  resolved,
					Precision: "resolved",
				})
			}
		}
		return

	case "class_definition", "mixin_declaration", "enum_declaration", "extension_declaration":
		if name := firstChildIdentifier(n, lang, src); name != "" {
			nextClass = name
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      name,
				Kind:      "class",
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  !strings.HasPrefix(name, "_"),
			})
		}

	case "function_signature", "method_signature":
		if name := extractDartFuncName(n, lang, src); name != "" {
			full := name
			kind := "func"
			if enclosingClass != "" {
				full = enclosingClass + "." + name
				kind = "method"
			}
			nextSym = full
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      full,
				Kind:      kind,
				Receiver:  enclosingClass,
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  !strings.HasPrefix(name, "_"),
			})
		}

	case "declaration", "function_body":
		// When walking a method/function declaration, capture its body under the signature's name.
		if nt == "declaration" {
			for i := 0; i < n.NamedChildCount(); i++ {
				c := n.NamedChild(i)
				if c.Type(lang) == "function_signature" || c.Type(lang) == "method_signature" {
					if name := extractDartFuncName(c, lang, src); name != "" {
						if enclosingClass != "" {
							nextSym = enclosingClass + "." + name
						} else {
							nextSym = name
						}
					}
				}
			}
		}

	case "selector":
		// Method or function invocation selector, e.g. .summary() or (args)
		if hasArgumentPart(n, lang) {
			callee := extractSelectorName(n, lang, src)
			if callee != "" {
				res.Calls = append(res.Calls, registry.ExtractedCall{
					CallerSymbol: nextSym,
					CalleeName:   callee,
					Line:         int(n.StartPoint().Row) + 1,
					Precision:    "syntactic",
				})
			}
		}
	}

	// Capture direct calls like Foo(...) where an identifier is followed by a selector with argument_part.
	for i := 0; i < n.NamedChildCount(); i++ {
		child := n.NamedChild(i)
		if child.Type(lang) == "identifier" && i+1 < n.NamedChildCount() {
			next := n.NamedChild(i + 1)
			if next.Type(lang) == "selector" && hasArgumentPart(next, lang) && extractSelectorName(next, lang, src) == "" {
				callee := child.Text(src)
				if callee != "" && callee != "if" && callee != "while" && callee != "for" && callee != "switch" {
					res.Calls = append(res.Calls, registry.ExtractedCall{
						CallerSymbol: nextSym,
						CalleeName:   callee,
						Line:         int(child.StartPoint().Row) + 1,
						Precision:    "syntactic",
					})
				}
			}
		}
		walkDart(child, lang, src, relPath, resolver, res, nextClass, nextSym)
	}
}

func findFirstStringLiteral(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if n == nil {
		return ""
	}
	if n.Type(lang) == "string_literal" {
		return strings.Trim(strings.TrimSpace(n.Text(src)), `"'`)
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		if s := findFirstStringLiteral(n.NamedChild(i), lang, src); s != "" {
			return s
		}
	}
	return ""
}

func firstChildIdentifier(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
		return nameNode.Text(src)
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		if c.Type(lang) == "identifier" {
			return c.Text(src)
		}
	}
	return ""
}

func extractDartFuncName(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
		return nameNode.Text(src)
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		ct := c.Type(lang)
		if ct == "identifier" {
			return c.Text(src)
		}
		if ct == "function_signature" || ct == "getter_signature" || ct == "setter_signature" {
			if inner := extractDartFuncName(c, lang, src); inner != "" {
				return inner
			}
		}
	}
	return ""
}

func hasArgumentPart(n *gotreesitter.Node, lang *gotreesitter.Language) bool {
	if n == nil {
		return false
	}
	if n.Type(lang) == "argument_part" || n.Type(lang) == "arguments" {
		return true
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		if hasArgumentPart(n.NamedChild(i), lang) {
			return true
		}
	}
	return false
}

func extractSelectorName(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		ct := c.Type(lang)
		if ct == "unconditional_assignable_selector" || ct == "conditional_assignable_selector" {
			return firstChildIdentifier(c, lang, src)
		}
	}
	return ""
}

func hasImportAtLine(imports []registry.ExtractedImport, uri string, line int) bool {
	for _, imp := range imports {
		if imp.RawPath == uri && imp.Line == line {
			return true
		}
	}
	return false
}

func countLines(src []byte) int {
	if len(src) == 0 {
		return 0
	}
	n := 0
	for _, b := range src {
		if b == '\n' {
			n++
		}
	}
	if src[len(src)-1] != '\n' {
		n++
	}
	return n
}
