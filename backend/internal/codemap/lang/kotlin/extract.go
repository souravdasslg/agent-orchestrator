// Fork addition (Map): Kotlin AST extractor using gotreesitter and source-set package resolution.
package kotlin

import (
	"path"
	"path/filepath"
	"strings"
	"sync"

	"github.com/odvcencio/gotreesitter"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

var parserPool = sync.Pool{New: func() any { return gotreesitter.NewParser(Language()) }}

// Resolver maps Kotlin package/symbol imports to repo-relative files via source-set folders.
type Resolver struct {
	knownFiles map[string]bool
	pkgToDir   map[string]string   // "com.lantern.core" -> "src/main/kotlin/com/lantern/core"
	pkgFiles   map[string][]string // "com.lantern.core" -> list of files in that package
	symToFile  map[string]string   // "com.lantern.core.Beacon" -> file path
}

// NewResolver indexes Kotlin source-set folders from the repo's file list.
func NewResolver(repoFiles []string) *Resolver {
	r := &Resolver{
		knownFiles: make(map[string]bool, len(repoFiles)),
		pkgToDir:   map[string]string{},
		pkgFiles:   map[string][]string{},
		symToFile:  map[string]string{},
	}
	for _, f := range repoFiles {
		slash := filepath.ToSlash(f)
		if !strings.HasSuffix(slash, ".kt") && !strings.HasSuffix(slash, ".kts") {
			continue
		}
		r.knownFiles[slash] = true
		if pkg := inferPackageFromSourceSet(slash); pkg != "" {
			dir := path.Dir(slash)
			r.pkgToDir[pkg] = dir
			r.pkgFiles[pkg] = append(r.pkgFiles[pkg], slash)
			stem := strings.TrimSuffix(strings.TrimSuffix(path.Base(slash), ".kt"), ".kts")
			r.symToFile[pkg+"."+stem] = slash
		}
	}
	return r
}

// RegisterExtractedFile indexes declared package and symbols for precise Kotlin import resolution.
func (r *Resolver) RegisterExtractedFile(f registry.ExtractedFile) {
	if r == nil || f.Package == "" {
		return
	}
	dir := path.Dir(f.Path)
	r.pkgToDir[f.Package] = dir
	r.pkgFiles[f.Package] = append(r.pkgFiles[f.Package], f.Path)
	for _, s := range f.Symbols {
		if !strings.Contains(s.Name, ".") {
			r.symToFile[f.Package+"."+s.Name] = f.Path
		}
	}
}

// Resolve resolves a Kotlin import path (e.g. "com.lantern.core.makeBeacon") to a file or package dir.
func (r *Resolver) Resolve(importPath string) (string, bool) {
	if r == nil || importPath == "" {
		return "", true
	}
	clean := strings.TrimSuffix(strings.TrimSpace(importPath), ".*")
	if file, ok := r.symToFile[clean]; ok {
		return file, false
	}
	if dir, ok := r.pkgToDir[clean]; ok {
		return dir, false
	}
	if idx := strings.LastIndex(clean, "."); idx > 0 {
		parentPkg := clean[:idx]
		if dir, ok := r.pkgToDir[parentPkg]; ok {
			// If there's only one file in that package, point to it; otherwise the package dir.
			if files := r.pkgFiles[parentPkg]; len(files) == 1 {
				return files[0], false
			}
			return dir, false
		}
	}
	return "", true
}

func inferPackageFromSourceSet(slashPath string) string {
	for _, marker := range []string{"/kotlin/", "/java/"} {
		if idx := strings.Index(slashPath, marker); idx >= 0 {
			rest := slashPath[idx+len(marker):]
			dir := path.Dir(rest)
			if dir != "." && dir != "" {
				return strings.ReplaceAll(dir, "/", ".")
			}
		}
	}
	return ""
}

// ExtractFile parses one Kotlin source file with gotreesitter.
func ExtractFile(relPath string, src []byte, resolver *Resolver) (registry.ExtractedFile, error) {
	slashPath := filepath.ToSlash(relPath)
	res := registry.ExtractedFile{
		Path:     slashPath,
		Language: "kotlin",
		Package:  inferPackageFromSourceSet(slashPath),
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

	walkKotlin(tree.RootNode(), lang, src, resolver, &res, "", "")
	return res, nil
}

func walkKotlin(
	n *gotreesitter.Node,
	lang *gotreesitter.Language,
	src []byte,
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
	case "package_header":
		pkg := extractKotlinQualified(n, lang, src, "package")
		if pkg != "" {
			res.Package = pkg
		}
		return

	case "import_header", "import":
		imp := extractKotlinQualified(n, lang, src, "import")
		if imp != "" {
			line := int(n.StartPoint().Row) + 1
			resolved, external := "", true
			if resolver != nil {
				resolved, external = resolver.Resolve(imp)
			}
			if !hasKotlinImport(res.Imports, imp, line) {
				res.Imports = append(res.Imports, registry.ExtractedImport{
					RawPath:   imp,
					Line:      line,
					External:  external,
					Resolved:  resolved,
					Precision: "resolved",
				})
			}
		}
		return

	case "class_declaration", "object_declaration":
		if name := kotlinIdent(n, lang, src); name != "" {
			nextClass = name
			kind := "class"
			if strings.Contains(n.Text(src), "interface ") {
				kind = "interface"
			}
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      name,
				Kind:      kind,
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  !strings.Contains(n.Text(src), "private "),
			})
		}

	case "function_declaration":
		if name := kotlinIdent(n, lang, src); name != "" {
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
				Exported:  !strings.Contains(n.Text(src), "private "),
			})
		}

	case "call_expression":
		if callee := extractKotlinCallee(n, lang, src); callee != "" {
			res.Calls = append(res.Calls, registry.ExtractedCall{
				CallerSymbol: nextSym,
				CalleeName:   callee,
				Line:         int(n.StartPoint().Row) + 1,
				Precision:    "syntactic",
			})
		}
	}

	for i := 0; i < n.NamedChildCount(); i++ {
		walkKotlin(n.NamedChild(i), lang, src, resolver, res, nextClass, nextSym)
	}
}

func extractKotlinQualified(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte, kw string) string {
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		ct := c.Type(lang)
		if ct == "identifier" || ct == "qualified_identifier" {
			return strings.TrimSpace(c.Text(src))
		}
	}
	txt := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(n.Text(src)), kw))
	if idx := strings.Index(txt, " as "); idx >= 0 {
		txt = txt[:idx]
	}
	return strings.TrimSpace(strings.TrimSuffix(txt, ";"))
}

func kotlinIdent(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
		return strings.TrimSpace(nameNode.Text(src))
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		ct := c.Type(lang)
		if ct == "simple_identifier" || ct == "type_identifier" || ct == "identifier" {
			return strings.TrimSpace(c.Text(src))
		}
	}
	return ""
}

func extractKotlinCallee(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if n.NamedChildCount() == 0 {
		return ""
	}
	first := n.NamedChild(0)
	if first == nil {
		return ""
	}
	txt := strings.TrimSpace(first.Text(src))
	if idx := strings.LastIndex(txt, "."); idx >= 0 && idx+1 < len(txt) {
		return txt[idx+1:]
	}
	return txt
}

func hasKotlinImport(imports []registry.ExtractedImport, raw string, line int) bool {
	for _, imp := range imports {
		if imp.RawPath == raw && imp.Line == line {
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
