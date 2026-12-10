// Fork addition (Map): Swift AST extractor using gotreesitter, Package.swift targets,
// and intra-module syntactic symbol edges.
package swift

import (
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/odvcencio/gotreesitter"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

var (
	parserPool   = sync.Pool{New: func() any { return gotreesitter.NewParser(Language()) }}
	targetNameRe = regexp.MustCompile(`\.(?:target|executableTarget|testTarget)\s*\(\s*name\s*:\s*"([^"]+)"`)
)

// Resolver tracks SwiftPM targets from Package.swift so module imports resolve locally.
type Resolver struct {
	root        string
	targetDirs  map[string]string // moduleName -> repo-relative target directory
	dirToModule map[string]string // repo-relative target dir -> moduleName
}

// NewResolver scans Package.swift in root (if present) for target names.
func NewResolver(root string) *Resolver {
	r := &Resolver{
		root:        root,
		targetDirs:  map[string]string{},
		dirToModule: map[string]string{},
	}
	raw, err := os.ReadFile(filepath.Join(root, "Package.swift"))
	if err != nil {
		return r
	}
	for _, match := range targetNameRe.FindAllStringSubmatch(string(raw), -1) {
		if len(match) < 2 {
			continue
		}
		name := match[1]
		dir := path.Join("Sources", name)
		r.targetDirs[name] = dir
		r.dirToModule[dir] = name
	}
	return r
}

// ModuleForFile returns the Swift module name owning relPath.
func (r *Resolver) ModuleForFile(relPath string) string {
	slash := filepath.ToSlash(relPath)
	if r != nil {
		for dir, mod := range r.dirToModule {
			if slash == dir || strings.HasPrefix(slash, dir+"/") {
				return mod
			}
		}
	}
	return path.Dir(slash)
}

// ResolveImport resolves a Swift `import Module` statement.
func (r *Resolver) ResolveImport(modName string) (string, bool) {
	if r != nil {
		if dir, ok := r.targetDirs[modName]; ok {
			return dir, false
		}
	}
	return "", true
}

// ExtractFile parses one Swift source file with gotreesitter.
func ExtractFile(relPath string, src []byte, resolver *Resolver) (registry.ExtractedFile, error) {
	slashPath := filepath.ToSlash(relPath)
	modName := path.Dir(slashPath)
	if resolver != nil {
		modName = resolver.ModuleForFile(slashPath)
	}
	res := registry.ExtractedFile{
		Path:     slashPath,
		Language: "swift",
		Package:  path.Dir(slashPath),
		Module:   modName,
		Lines:    countLines(src),
	}

	p, _ := parserPool.Get().(*gotreesitter.Parser)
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

	walkSwift(tree.RootNode(), lang, src, resolver, &res, "", "")
	return res, nil
}

func walkSwift(
	n *gotreesitter.Node,
	lang *gotreesitter.Language,
	src []byte,
	resolver *Resolver,
	res *registry.ExtractedFile,
	enclosingType string,
	enclosingSym string,
) {
	if n == nil {
		return
	}
	nt := n.Type(lang)
	nextType := enclosingType
	nextSym := enclosingSym

	switch nt {
	case "import_declaration":
		mod := extractSwiftImportName(n, lang, src)
		if mod != "" {
			resolved, external := "", true
			if resolver != nil {
				resolved, external = resolver.ResolveImport(mod)
			}
			res.Imports = append(res.Imports, registry.ExtractedImport{
				RawPath:   mod,
				Line:      int(n.StartPoint().Row) + 1,
				External:  external,
				Resolved:  resolved,
				Precision: "resolved",
			})
		}
		return

	case "class_declaration", "protocol_declaration":
		if name := swiftChildName(n, lang, src); name != "" {
			nextType = name
			kind := "class"
			if nt == "protocol_declaration" {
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
		if name := swiftChildName(n, lang, src); name != "" {
			full := name
			kind := "func"
			if enclosingType != "" {
				full = enclosingType + "." + name
				kind = "method"
			}
			nextSym = full
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      full,
				Kind:      kind,
				Receiver:  enclosingType,
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  !strings.Contains(n.Text(src), "private "),
			})
		}

	case "call_expression":
		if callee := extractSwiftCallee(n, lang, src); callee != "" {
			res.Calls = append(res.Calls, registry.ExtractedCall{
				CallerSymbol: nextSym,
				CalleeName:   callee,
				Line:         int(n.StartPoint().Row) + 1,
				Precision:    "syntactic",
			})
		}
	}

	for i := 0; i < n.NamedChildCount(); i++ {
		walkSwift(n.NamedChild(i), lang, src, resolver, res, nextType, nextSym)
	}
}

// IntraModuleEdge represents a syntactic file-to-file reference inside one Swift module.
type IntraModuleEdge struct {
	FromFile string
	ToFile   string
	Symbol   string
	Line     int
}

// ResolveIntraModuleEdges connects Swift files in the same module via symbol names
// (since Swift files within one target see each other without explicit imports).
func ResolveIntraModuleEdges(files []registry.ExtractedFile) []IntraModuleEdge {
	// Map module -> symbolName -> defining file path
	modSymbols := map[string]map[string]string{}
	for _, f := range files {
		if f.Language != "swift" {
			continue
		}
		if modSymbols[f.Module] == nil {
			modSymbols[f.Module] = map[string]string{}
		}
		for _, s := range f.Symbols {
			modSymbols[f.Module][s.Name] = f.Path
			if idx := strings.LastIndex(s.Name, "."); idx >= 0 {
				short := s.Name[idx+1:]
				if _, exists := modSymbols[f.Module][short]; !exists {
					modSymbols[f.Module][short] = f.Path
				}
			}
		}
	}

	var edges []IntraModuleEdge
	seen := map[string]bool{}
	for _, f := range files {
		if f.Language != "swift" {
			continue
		}
		syms := modSymbols[f.Module]
		for _, c := range f.Calls {
			target, ok := syms[c.CalleeName]
			if !ok || target == f.Path {
				continue
			}
			key := f.Path + "->" + target + ":" + c.CalleeName
			if seen[key] {
				continue
			}
			seen[key] = true
			edges = append(edges, IntraModuleEdge{
				FromFile: f.Path,
				ToFile:   target,
				Symbol:   c.CalleeName,
				Line:     c.Line,
			})
		}
	}
	return edges
}

func extractSwiftImportName(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		if c.Type(lang) == "identifier" {
			return strings.TrimSpace(c.Text(src))
		}
	}
	txt := strings.TrimSpace(strings.TrimPrefix(n.Text(src), "import"))
	if fields := strings.Fields(txt); len(fields) > 0 {
		return fields[len(fields)-1]
	}
	return ""
}

func swiftChildName(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
		return strings.TrimSpace(nameNode.Text(src))
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		c := n.NamedChild(i)
		ct := c.Type(lang)
		if ct == "type_identifier" || ct == "simple_identifier" || ct == "identifier" {
			return strings.TrimSpace(c.Text(src))
		}
	}
	return ""
}

func extractSwiftCallee(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	if n.NamedChildCount() == 0 {
		return ""
	}
	first := n.NamedChild(0)
	if first == nil {
		return ""
	}
	switch first.Type(lang) {
	case "simple_identifier", "type_identifier":
		return strings.TrimSpace(first.Text(src))
	case "navigation_expression":
		// e.g. st.label() -> label
		txt := strings.TrimSpace(first.Text(src))
		if idx := strings.LastIndex(txt, "."); idx >= 0 && idx+1 < len(txt) {
			return txt[idx+1:]
		}
		return txt
	default:
		txt := strings.TrimSpace(first.Text(src))
		if idx := strings.LastIndex(txt, "."); idx >= 0 && idx+1 < len(txt) {
			return txt[idx+1:]
		}
		return txt
	}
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
