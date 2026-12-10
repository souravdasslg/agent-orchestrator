// Fork addition (Map): Go AST extractor using standard library go/parser and go/ast.
package golang

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"path"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

// ExtractFile parses one Go file and extracts its imports, declarations, and calls with precision.
func ExtractFile(moduleRelDir, modulePath, relPath string, src []byte) (registry.ExtractedFile, error) {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, relPath, src, parser.ParseComments)
	res := registry.ExtractedFile{
		Path:     filepath.ToSlash(relPath),
		Language: "go",
		Module:   modulePath,
		Lines:    countNewlines(src),
	}
	pkgRel := packageRelPath(moduleRelDir, relPath)
	res.Package = pkgRel
	if err != nil {
		res.ParseErr = err.Error()
		if file == nil {
			return res, err
		}
	}

	// Build import alias map: local identifier -> full import path & internal pkg path.
	aliasToInternal := map[string]string{}
	aliasToRaw := map[string]string{}
	for _, imp := range file.Imports {
		rawPath := strings.Trim(imp.Path.Value, `"`)
		line := fset.Position(imp.Pos()).Line
		var alias string
		if imp.Name != nil {
			alias = imp.Name.Name
		} else {
			alias = defaultImportAlias(rawPath)
		}
		external := true
		resolved := ""
		if modulePath != "" && (rawPath == modulePath || strings.HasPrefix(rawPath, modulePath+"/")) {
			external = false
			if rawPath == modulePath {
				resolved = "(root)"
			} else {
				resolved = strings.TrimPrefix(rawPath, modulePath+"/")
			}
			if alias != "_" && alias != "." && alias != "" {
				aliasToInternal[alias] = resolved
			}
		}
		if alias != "_" && alias != "." && alias != "" {
			aliasToRaw[alias] = rawPath
		}
		res.Imports = append(res.Imports, registry.ExtractedImport{
			RawPath:   rawPath,
			Alias:     alias,
			Line:      line,
			External:  external,
			Resolved:  resolved,
			Precision: "resolved",
		})
	}

	// Collect struct field types in this file so calls like s.store.ApproveCrewJob
	// or c.Svc.ApprovePlan can resolve receiver types when declared in the same file.
	structFieldTypes := map[string]map[string]string{} // structName -> fieldName -> importedPkgOrLocalType
	for _, decl := range file.Decls {
		gd, ok := decl.(*ast.GenDecl)
		if !ok {
			continue
		}
		for _, spec := range gd.Specs {
			ts, ok := spec.(*ast.TypeSpec)
			if !ok {
				continue
			}
			startLine := fset.Position(ts.Pos()).Line
			endLine := fset.Position(ts.End()).Line
			kind := "type"
			if _, isIface := ts.Type.(*ast.InterfaceType); isIface {
				kind = "interface"
			}
			res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
				Name:      ts.Name.Name,
				Kind:      kind,
				LineStart: startLine,
				LineEnd:   endLine,
				Exported:  ast.IsExported(ts.Name.Name),
			})
			if st, ok := ts.Type.(*ast.StructType); ok && st.Fields != nil {
				fields := map[string]string{}
				for _, field := range st.Fields.List {
					typePkg := exprTypePkg(field.Type, aliasToInternal)
					if typePkg == "" {
						continue
					}
					for _, name := range field.Names {
						fields[name.Name] = typePkg
					}
				}
				if len(fields) > 0 {
					structFieldTypes[ts.Name.Name] = fields
				}
			}
		}
	}

	// Collect functions, methods, and calls inside their bodies.
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok {
			continue
		}
		startLine := fset.Position(fn.Pos()).Line
		endLine := fset.Position(fn.End()).Line
		recvType := receiverTypeName(fn.Recv)
		recvVar := receiverVarName(fn.Recv)
		symName := fn.Name.Name
		kind := "func"
		if recvType != "" {
			symName = recvType + "." + fn.Name.Name
			kind = "method"
		}
		res.Symbols = append(res.Symbols, registry.ExtractedSymbol{
			Name:      symName,
			Kind:      kind,
			Receiver:  recvType,
			Signature: formatFuncSignature(fn.Type),
			LineStart: startLine,
			LineEnd:   endLine,
			Exported:  ast.IsExported(fn.Name.Name),
		})
		if fn.Body == nil {
			continue
		}
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			line := fset.Position(call.Pos()).Line
			firstArg := firstStringArg(call.Args)
			switch fun := call.Fun.(type) {
			case *ast.Ident:
				if isGoBuiltin(fun.Name) {
					return true
				}
				res.Calls = append(res.Calls, registry.ExtractedCall{
					CallerSymbol: symName,
					CalleeName:   fun.Name,
					TargetPkg:    pkgRel,
					Line:         line,
					Precision:    "resolved",
					FirstArg:     firstArg,
				})
			case *ast.SelectorExpr:
				callee := fun.Sel.Name
				qual := selectorChain(fun.X)
				// Case 1: direct package-qualified call: alias.Func(...)
				if id, ok := fun.X.(*ast.Ident); ok {
					if targetPkg, isInternal := aliasToInternal[id.Name]; isInternal {
						res.Calls = append(res.Calls, registry.ExtractedCall{
							CallerSymbol: symName,
							CalleeName:   callee,
							Qualifier:    id.Name,
							TargetPkg:    targetPkg,
							Line:         line,
							Precision:    "resolved",
							FirstArg:     firstArg,
						})
						return true
					}
					// Same-receiver method call: s.GetJob(...)
					if recvVar != "" && id.Name == recvVar {
						res.Calls = append(res.Calls, registry.ExtractedCall{
							CallerSymbol: symName,
							CalleeName:   recvType + "." + callee,
							Qualifier:    id.Name,
							TargetPkg:    pkgRel,
							Line:         line,
							Precision:    "resolved",
							FirstArg:     firstArg,
						})
						return true
					}
					// Skip stdlib/external package calls like fmt.Sprintf, strings.TrimSpace unless needed for rules.
					if rawImp, ok := aliasToRaw[id.Name]; ok && !strings.Contains(rawImp, ".") {
						return true
					}
				}
				// Case 2: field-chained receiver call: s.store.ApproveCrewJob(...)
				targetPkg := ""
				if selX, ok := fun.X.(*ast.SelectorExpr); ok {
					if baseID, ok := selX.X.(*ast.Ident); ok && recvVar != "" && baseID.Name == recvVar {
						if ft, ok := structFieldTypes[recvType][selX.Sel.Name]; ok {
							targetPkg = ft
						}
					}
				}
				res.Calls = append(res.Calls, registry.ExtractedCall{
					CallerSymbol: symName,
					CalleeName:   callee,
					Qualifier:    qual,
					TargetPkg:    targetPkg,
					Line:         line,
					Precision:    "syntactic",
					FirstArg:     firstArg,
				})
			}
			return true
		})
	}

	return res, nil
}

func packageRelPath(moduleRelDir, relPath string) string {
	slash := filepath.ToSlash(relPath)
	if moduleRelDir != "" {
		slash = strings.TrimPrefix(slash, moduleRelDir+"/")
	}
	dir := path.Dir(slash)
	if dir == "." || dir == "" {
		return "(root)"
	}
	return dir
}

func defaultImportAlias(importPath string) string {
	base := path.Base(importPath)
	// Strip major version suffixes like /v5 -> use parent segment.
	if len(base) >= 2 && base[0] == 'v' && base[1] >= '0' && base[1] <= '9' {
		parent := path.Base(path.Dir(importPath))
		if parent != "." && parent != "/" {
			base = parent
		}
	}
	if idx := strings.LastIndex(base, "-"); idx >= 0 && idx+1 < len(base) {
		base = base[idx+1:]
	}
	return base
}

func receiverTypeName(recv *ast.FieldList) string {
	if recv == nil || len(recv.List) == 0 {
		return ""
	}
	t := recv.List[0].Type
	if star, ok := t.(*ast.StarExpr); ok {
		t = star.X
	}
	if idx, ok := t.(*ast.IndexExpr); ok {
		t = idx.X
	}
	if id, ok := t.(*ast.Ident); ok {
		return id.Name
	}
	return ""
}

func receiverVarName(recv *ast.FieldList) string {
	if recv == nil || len(recv.List) == 0 || len(recv.List[0].Names) == 0 {
		return ""
	}
	return recv.List[0].Names[0].Name
}

func exprTypePkg(expr ast.Expr, aliasToInternal map[string]string) string {
	switch t := expr.(type) {
	case *ast.StarExpr:
		return exprTypePkg(t.X, aliasToInternal)
	case *ast.SelectorExpr:
		if id, ok := t.X.(*ast.Ident); ok {
			if pkg, ok := aliasToInternal[id.Name]; ok {
				return pkg
			}
		}
	}
	return ""
}

func selectorChain(expr ast.Expr) string {
	switch e := expr.(type) {
	case *ast.Ident:
		return e.Name
	case *ast.SelectorExpr:
		prefix := selectorChain(e.X)
		if prefix != "" {
			return prefix + "." + e.Sel.Name
		}
		return e.Sel.Name
	default:
		return ""
	}
}

func firstStringArg(args []ast.Expr) string {
	if len(args) == 0 {
		return ""
	}
	lit, ok := args[0].(*ast.BasicLit)
	if !ok || lit.Kind != token.STRING {
		return ""
	}
	return strings.Trim(lit.Value, "\"`")
}

func formatFuncSignature(ft *ast.FuncType) string {
	if ft == nil {
		return "()"
	}
	var params []string
	if ft.Params != nil {
		for _, field := range ft.Params.List {
			if len(field.Names) == 0 {
				params = append(params, shortExpr(field.Type))
				continue
			}
			for _, n := range field.Names {
				params = append(params, n.Name)
			}
		}
	}
	var results []string
	if ft.Results != nil {
		for _, field := range ft.Results.List {
			results = append(results, shortExpr(field.Type))
		}
	}
	sig := "(" + strings.Join(params, ", ") + ")"
	if len(results) == 1 {
		sig += " " + results[0]
	} else if len(results) > 1 {
		sig += " (" + strings.Join(results, ", ") + ")"
	}
	return sig
}

func shortExpr(e ast.Expr) string {
	switch t := e.(type) {
	case *ast.Ident:
		return t.Name
	case *ast.StarExpr:
		return "*" + shortExpr(t.X)
	case *ast.SelectorExpr:
		return shortExpr(t.X) + "." + t.Sel.Name
	case *ast.ArrayType:
		return "[]" + shortExpr(t.Elt)
	case *ast.MapType:
		return fmt.Sprintf("map[%s]%s", shortExpr(t.Key), shortExpr(t.Value))
	case *ast.Ellipsis:
		return "..." + shortExpr(t.Elt)
	default:
		return "any"
	}
}

func isGoBuiltin(name string) bool {
	switch name {
	case "append", "cap", "clear", "close", "complex", "copy", "delete", "imag",
		"len", "make", "max", "min", "new", "panic", "print", "println", "real", "recover",
		"string", "int", "int64", "int32", "uint", "uint64", "uint32", "float64", "float32", "byte", "rune", "bool", "error", "any":
		return true
	}
	return false
}

func countNewlines(src []byte) int {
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
