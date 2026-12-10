// Fork addition (Map): TypeScript, TSX, and JavaScript AST extractor using gotreesitter.
package typescript

import (
	"path"
	"path/filepath"
	"strings"
	"sync"

	"github.com/odvcencio/gotreesitter"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

var (
	tsParserPool  = sync.Pool{New: func() any { return gotreesitter.NewParser(LanguageTS()) }}
	tsxParserPool = sync.Pool{New: func() any { return gotreesitter.NewParser(LanguageTSX()) }}
	jsParserPool  = sync.Pool{New: func() any { return gotreesitter.NewParser(LanguageJS()) }}
)

// ExtractFile parses one TS, TSX, or JS file and extracts symbols, resolved imports, and calls.
func ExtractFile(language, relPath string, src []byte, resolver *Resolver) (registry.ExtractedFile, error) {
	slashPath := filepath.ToSlash(relPath)
	res := registry.ExtractedFile{
		Path:     slashPath,
		Language: language,
		Package:  path.Dir(slashPath),
		Lines:    countLines(src),
	}

	var pool *sync.Pool
	var lang *gotreesitter.Language
	switch language {
	case "tsx":
		pool = &tsxParserPool
		lang = LanguageTSX()
	case "javascript":
		pool = &jsParserPool
		lang = LanguageJS()
	default:
		pool = &tsParserPool
		lang = LanguageTS()
	}

	p, _ := pool.Get().(*gotreesitter.Parser)
	defer pool.Put(p)

	tree, err := p.Parse(src)
	if err != nil {
		res.ParseErr = err.Error()
		return res, err
	}
	if tree == nil || tree.RootNode() == nil {
		return res, nil
	}
	defer tree.Release()

	// Maps local imported identifier -> resolved repo-relative file path.
	importedBindings := map[string]string{}
	localSymbols := map[string]bool{}

	// First pass: collect imports and top-level/class symbols.
	root := tree.RootNode()
	collectImportsAndSymbols(root, lang, src, slashPath, resolver, &res, importedBindings, localSymbols, "")

	// Second pass: collect calls with enclosing symbol context.
	collectCalls(root, lang, src, slashPath, &res, importedBindings, localSymbols, "")

	return res, nil
}

func collectImportsAndSymbols(
	n *gotreesitter.Node,
	lang *gotreesitter.Language,
	src []byte,
	relPath string,
	resolver *Resolver,
	res *registry.ExtractedFile,
	importedBindings map[string]string,
	localSymbols map[string]bool,
	enclosingClass string,
) {
	if n == nil {
		return
	}
	nodeType := n.Type(lang)
	switch nodeType {
	case "import_statement":
		srcNode := n.ChildByFieldName("source", lang)
		if srcNode != nil {
			rawSpec := unquote(srcNode.Text(src))
			line := int(n.StartPoint().Row) + 1
			resolved, external := resolveSpec(resolver, relPath, rawSpec)
			res.Imports = append(res.Imports, registry.ExtractedImport{
				RawPath:   rawSpec,
				Line:      line,
				External:  external,
				Resolved:  resolved,
				Precision: "resolved",
			})
			if !external && resolved != "" {
				collectImportBindingNames(n, lang, src, resolved, importedBindings)
			}
		}
		return

	case "export_statement":
		if srcNode := n.ChildByFieldName("source", lang); srcNode != nil {
			rawSpec := unquote(srcNode.Text(src))
			line := int(n.StartPoint().Row) + 1
			resolved, external := resolveSpec(resolver, relPath, rawSpec)
			res.Imports = append(res.Imports, registry.ExtractedImport{
				RawPath:   rawSpec,
				Line:      line,
				External:  external,
				Resolved:  resolved,
				Precision: "resolved",
			})
		}

	case "function_declaration":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			name := nameNode.Text(src)
			localSymbols[name] = true
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      name,
				Kind:      "func",
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  isExportedTS(n, lang),
			})
		}

	case "class_declaration", "abstract_class_declaration":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			cls := nameNode.Text(src)
			localSymbols[cls] = true
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      cls,
				Kind:      "class",
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  isExportedTS(n, lang),
			})
			for i := 0; i < n.NamedChildCount(); i++ {
				collectImportsAndSymbols(n.NamedChild(i), lang, src, relPath, resolver, res, importedBindings, localSymbols, cls)
			}
			return
		}

	case "interface_declaration", "type_alias_declaration":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			name := nameNode.Text(src)
			kind := "type"
			if nodeType == "interface_declaration" {
				kind = "interface"
			}
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      name,
				Kind:      kind,
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  isExportedTS(n, lang),
			})
		}

	case "method_definition":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			name := nameNode.Text(src)
			fullName := name
			if enclosingClass != "" {
				fullName = enclosingClass + "." + name
			}
			localSymbols[fullName] = true
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      fullName,
				Kind:      "method",
				Receiver:  enclosingClass,
				LineStart: int(n.StartPoint().Row) + 1,
				LineEnd:   int(n.EndPoint().Row) + 1,
				Exported:  true,
			})
		}

	case "variable_declarator":
		nameNode := n.ChildByFieldName("name", lang)
		valNode := n.ChildByFieldName("value", lang)
		if nameNode != nil && valNode != nil && nameNode.Type(lang) == "identifier" {
			name := nameNode.Text(src)
			vt := valNode.Type(lang)
			if vt == "arrow_function" || vt == "function_expression" || vt == "call_expression" {
				// Record top-level const functions and React.memo/forwardRef components.
				if isTopLevelDeclarator(n, lang) {
					kind := "func"
					if vt == "call_expression" {
						// Check if it's memo/forwardRef or factory returning an object of methods.
						if isComponentWrapper(valNode, lang, src) {
							kind = "component"
						} else if !isExportedDeclarator(n, lang) {
							kind = ""
						}
					}
					if kind != "" {
						localSymbols[name] = true
						res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
							Name:      name,
							Kind:      kind,
							LineStart: int(n.StartPoint().Row) + 1,
							LineEnd:   int(n.EndPoint().Row) + 1,
							Exported:  isExportedDeclarator(n, lang),
						})
					}
				}
			}
			// If it's an object literal (e.g. export const crewDaemonClient = { async approvePlan(...) {} }),
			// recurse with enclosingClass = name so its methods become crewDaemonClient.approvePlan.
			if vt == "object" && isTopLevelDeclarator(n, lang) {
				localSymbols[name] = true
				for i := 0; i < valNode.NamedChildCount(); i++ {
					collectImportsAndSymbols(valNode.NamedChild(i), lang, src, relPath, resolver, res, importedBindings, localSymbols, name)
				}
				return
			}
		}

	case "pair":
		if enclosingClass != "" {
			keyNode := n.ChildByFieldName("key", lang)
			valNode := n.ChildByFieldName("value", lang)
			if keyNode != nil && valNode != nil {
				vt := valNode.Type(lang)
				if vt == "arrow_function" || vt == "function_expression" {
					fullName := enclosingClass + "." + unquote(keyNode.Text(src))
					localSymbols[fullName] = true
					res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
						Name:      fullName,
						Kind:      "method",
						Receiver:  enclosingClass,
						LineStart: int(n.StartPoint().Row) + 1,
						LineEnd:   int(n.EndPoint().Row) + 1,
						Exported:  true,
					})
				}
			}
		}

	case "call_expression":
		// CommonJS require("...") or dynamic import("...")
		fn := n.ChildByFieldName("function", lang)
		if fn != nil {
			fnText := fn.Text(src)
			if fnText == "require" || fn.Type(lang) == "import" {
				if arg := firstStringCallArg(n, lang, src); arg != "" {
					resolved, external := resolveSpec(resolver, relPath, arg)
					res.Imports = append(res.Imports, registry.ExtractedImport{
						RawPath:   arg,
						Line:      int(n.StartPoint().Row) + 1,
						External:  external,
						Resolved:  resolved,
						Precision: "resolved",
					})
				}
			}
		}
	}

	for i := 0; i < n.NamedChildCount(); i++ {
		collectImportsAndSymbols(n.NamedChild(i), lang, src, relPath, resolver, res, importedBindings, localSymbols, enclosingClass)
	}
}

func collectCalls(
	n *gotreesitter.Node,
	lang *gotreesitter.Language,
	src []byte,
	relPath string,
	res *registry.ExtractedFile,
	importedBindings map[string]string,
	localSymbols map[string]bool,
	enclosingSym string,
) {
	if n == nil {
		return
	}
	nextSym := enclosingSym
	switch n.Type(lang) {
	case "function_declaration":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			nextSym = nameNode.Text(src)
		}
	case "method_definition":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			name := nameNode.Text(src)
			if enclosingSym != "" && !strings.Contains(enclosingSym, ".") {
				nextSym = enclosingSym + "." + name
			} else {
				nextSym = name
			}
		}
	case "class_declaration", "abstract_class_declaration":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil {
			nextSym = nameNode.Text(src)
		}
	case "variable_declarator":
		if nameNode := n.ChildByFieldName("name", lang); nameNode != nil && nameNode.Type(lang) == "identifier" {
			if isTopLevelDeclarator(n, lang) {
				nextSym = nameNode.Text(src)
			}
		}
	case "pair":
		if enclosingSym != "" && !strings.Contains(enclosingSym, ".") {
			if keyNode := n.ChildByFieldName("key", lang); keyNode != nil {
				if valNode := n.ChildByFieldName("value", lang); valNode != nil {
					vt := valNode.Type(lang)
					if vt == "arrow_function" || vt == "function_expression" {
						nextSym = enclosingSym + "." + unquote(keyNode.Text(src))
					}
				}
			}
		}
	case "call_expression":
		fn := n.ChildByFieldName("function", lang)
		if fn != nil {
			line := int(n.StartPoint().Row) + 1
			firstArg := firstStringCallArg(n, lang, src)
			switch fn.Type(lang) {
			case "identifier":
				name := fn.Text(src)
				if name != "require" && !isJSNoise(name) {
					targetPkg := ""
					prec := "syntactic"
					if impFile, ok := importedBindings[name]; ok {
						targetPkg = impFile
						prec = "resolved"
					} else if localSymbols[name] {
						targetPkg = relPath
						prec = "resolved"
					}
					res.Calls = append(res.Calls, registry.ExtractedCall{
						CallerSymbol: nextSym,
						CalleeName:   name,
						TargetPkg:    targetPkg,
						Line:         line,
						Precision:    prec,
						FirstArg:     firstArg,
					})
				}
			case "member_expression":
				obj := fn.ChildByFieldName("object", lang)
				prop := fn.ChildByFieldName("property", lang)
				if prop != nil {
					callee := prop.Text(src)
					qual := ""
					if obj != nil {
						qual = obj.Text(src)
					}
					if !isJSMemberNoise(qual, callee) {
						targetPkg := ""
						prec := "syntactic"
						if rootIdent := rootIdentifier(qual); rootIdent != "" {
							if impFile, ok := importedBindings[rootIdent]; ok {
								targetPkg = impFile
								prec = "resolved"
							}
						}
						res.Calls = append(res.Calls, registry.ExtractedCall{
							CallerSymbol: nextSym,
							CalleeName:   callee,
							Qualifier:    qual,
							TargetPkg:    targetPkg,
							Line:         line,
							Precision:    prec,
							FirstArg:     firstArg,
						})
					}
				}
			}
		}
	}

	for i := 0; i < n.NamedChildCount(); i++ {
		collectCalls(n.NamedChild(i), lang, src, relPath, res, importedBindings, localSymbols, nextSym)
	}
}

func collectImportBindingNames(n *gotreesitter.Node, lang *gotreesitter.Language, src []byte, resolved string, out map[string]string) {
	if n == nil {
		return
	}
	switch n.Type(lang) {
	case "import_specifier":
		alias := n.ChildByFieldName("alias", lang)
		name := n.ChildByFieldName("name", lang)
		if alias != nil {
			out[alias.Text(src)] = resolved
		} else if name != nil {
			out[name.Text(src)] = resolved
		}
		return
	case "namespace_import":
		for i := 0; i < n.NamedChildCount(); i++ {
			c := n.NamedChild(i)
			if c.Type(lang) == "identifier" {
				out[c.Text(src)] = resolved
			}
		}
		return
	case "import_clause":
		for i := 0; i < n.NamedChildCount(); i++ {
			c := n.NamedChild(i)
			if c.Type(lang) == "identifier" {
				out[c.Text(src)] = resolved
			} else {
				collectImportBindingNames(c, lang, src, resolved, out)
			}
		}
		return
	}
	for i := 0; i < n.NamedChildCount(); i++ {
		collectImportBindingNames(n.NamedChild(i), lang, src, resolved, out)
	}
}

func resolveSpec(resolver *Resolver, relPath, spec string) (string, bool) {
	if resolver != nil {
		return resolver.Resolve(relPath, spec)
	}
	if strings.HasPrefix(spec, "./") || strings.HasPrefix(spec, "../") {
		return path.Clean(path.Join(path.Dir(relPath), spec)), false
	}
	return "", true
}

func isExportedTS(n *gotreesitter.Node, lang *gotreesitter.Language) bool {
	p := n.Parent()
	return p != nil && p.Type(lang) == "export_statement"
}

func isTopLevelDeclarator(n *gotreesitter.Node, lang *gotreesitter.Language) bool {
	decl := n.Parent()
	if decl == nil {
		return false
	}
	p := decl.Parent()
	if p == nil {
		return false
	}
	pt := p.Type(lang)
	return pt == "program" || pt == "export_statement"
}

func isExportedDeclarator(n *gotreesitter.Node, lang *gotreesitter.Language) bool {
	decl := n.Parent()
	if decl == nil {
		return false
	}
	p := decl.Parent()
	return p != nil && p.Type(lang) == "export_statement"
}

func isComponentWrapper(callNode *gotreesitter.Node, lang *gotreesitter.Language, src []byte) bool {
	fn := callNode.ChildByFieldName("function", lang)
	if fn == nil {
		return false
	}
	txt := fn.Text(src)
	return txt == "memo" || txt == "React.memo" || txt == "forwardRef" || txt == "React.forwardRef"
}

func firstStringCallArg(callNode *gotreesitter.Node, lang *gotreesitter.Language, src []byte) string {
	args := callNode.ChildByFieldName("arguments", lang)
	if args == nil || args.NamedChildCount() == 0 {
		return ""
	}
	first := args.NamedChild(0)
	if first == nil {
		return ""
	}
	t := first.Type(lang)
	if t == "string" || t == "template_string" {
		return unquote(first.Text(src))
	}
	return ""
}

func unquote(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') || (s[0] == '`' && s[len(s)-1] == '`') {
			return s[1 : len(s)-1]
		}
	}
	return s
}

func rootIdentifier(qual string) string {
	if qual == "" {
		return ""
	}
	if idx := strings.IndexAny(qual, ".(["); idx >= 0 {
		return qual[:idx]
	}
	return qual
}

func isJSNoise(name string) bool {
	switch name {
	case "Boolean", "String", "Number", "Object", "Array", "Error", "Map", "Set", "Promise", "Symbol", "Date", "RegExp", "JSON", "Math", "parseInt", "parseFloat", "isNaN", "setTimeout", "clearTimeout", "setInterval", "clearInterval":
		return true
	}
	return false
}

func isJSMemberNoise(qual, callee string) bool {
	if qual == "console" || qual == "Math" || qual == "Object" || qual == "Array" || qual == "JSON" {
		return true
	}
	switch callee {
	case "map", "filter", "reduce", "forEach", "find", "some", "every", "includes", "push", "pop", "slice", "splice", "join", "split", "trim", "toLowerCase", "toUpperCase", "replace", "startsWith", "endsWith", "length", "toString":
		return true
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
