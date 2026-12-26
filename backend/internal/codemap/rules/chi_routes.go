// Fork addition (Map): chi router rule extracting HTTP method, path template, and handler symbol.
package rules

import (
	"bytes"
	"go/ast"
	"go/parser"
	"go/token"
	"path"
	"strings"
)

// ChiRoute describes one HTTP route registered on a chi.Router.
type ChiRoute struct {
	Method        string `json:"method"`
	Path          string `json:"path"`
	NormalizedKey string `json:"normalizedKey"` // e.g. "POST /projects/{}/crew/jobs/{}/approve"
	Handler       string `json:"handler"`       // e.g. "CrewController.approvePlan"
	FilePath      string `json:"filePath"`
	Line          int    `json:"line"`
	Pkg           string `json:"pkg"`
}

var chiHTTPMethods = map[string]string{
	"Get":     "GET",
	"Post":    "POST",
	"Put":     "PUT",
	"Patch":   "PATCH",
	"Delete":  "DELETE",
	"Head":    "HEAD",
	"Options": "OPTIONS",
}

// IsRouteFile reports whether the path of a Go file alone says that it may register chi routes.
func IsRouteFile(relPath string) bool {
	return strings.Contains(relPath, "httpd") || strings.Contains(relPath, "router") ||
		strings.Contains(relPath, "controller") || strings.Contains(relPath, "routes")
}

// UsesChiRouter reports whether Go source names chi.Router.
func UsesChiRouter(src []byte) bool {
	return bytes.Contains(src, []byte("chi.Router"))
}

// ExtractChiRoutes parses a Go file for chi route registrations (r.Get/Post/Put/Patch/Delete/Route/Method).
func ExtractChiRoutes(relPath, pkg string, src []byte) []ChiRoute {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, relPath, src, 0)
	if err != nil && file == nil {
		return nil
	}

	var routes []ChiRoute
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil {
			continue
		}
		recvType := ""
		if fn.Recv != nil && len(fn.Recv.List) > 0 {
			recvType = chiRecvTypeName(fn.Recv.List[0].Type)
		}
		walkChiBlock(fset, fn.Body, "", recvType, relPath, pkg, &routes)
	}
	return routes
}

func walkChiBlock(fset *token.FileSet, block ast.Node, prefix, recvType, relPath, pkg string, out *[]ChiRoute) {
	ast.Inspect(block, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		sel, ok := call.Fun.(*ast.SelectorExpr)
		if !ok {
			return true
		}
		methodName := sel.Sel.Name

		// Nested r.Route("/prefix", func(r chi.Router) { ... })
		if methodName == "Route" && len(call.Args) >= 2 {
			subPrefix := extractGoStringLit(call.Args[0])
			if fl, ok := call.Args[1].(*ast.FuncLit); ok && subPrefix != "" {
				walkChiBlock(fset, fl.Body, joinRoutePath(prefix, subPrefix), recvType, relPath, pkg, out)
				return false
			}
		}

		// r.Method("GET", "/path", handler) or r.MethodFunc("GET", "/path", handler)
		if (methodName == "Method" || methodName == "MethodFunc") && len(call.Args) >= 3 {
			httpMethod := strings.ToUpper(extractGoStringLit(call.Args[0]))
			routePath := extractGoStringLit(call.Args[1])
			if httpMethod != "" && routePath != "" {
				fullPath := joinRoutePath(prefix, routePath)
				*out = append(*out, ChiRoute{
					Method:        httpMethod,
					Path:          fullPath,
					NormalizedKey: NormalizeRouteKey(httpMethod, fullPath),
					Handler:       extractHandlerName(call.Args[2], recvType),
					FilePath:      relPath,
					Line:          fset.Position(call.Pos()).Line,
					Pkg:           pkg,
				})
			}
			return true
		}

		// r.Get|Post|Put|Patch|Delete("/path", handler)
		if httpMethod, isHTTP := chiHTTPMethods[methodName]; isHTTP && len(call.Args) >= 2 {
			routePath := extractGoStringLit(call.Args[0])
			if routePath == "" || !strings.HasPrefix(routePath, "/") {
				return true
			}
			fullPath := joinRoutePath(prefix, routePath)
			*out = append(*out, ChiRoute{
				Method:        httpMethod,
				Path:          fullPath,
				NormalizedKey: NormalizeRouteKey(httpMethod, fullPath),
				Handler:       extractHandlerName(call.Args[1], recvType),
				FilePath:      relPath,
				Line:          fset.Position(call.Pos()).Line,
				Pkg:           pkg,
			})
		}
		return true
	})
}

// NormalizeRouteKey normalizes an HTTP method and path template by stripping /api/v1
// and replacing `{param}` placeholders with `{}` so chi routes and TS apiClient calls match reliably.
func NormalizeRouteKey(method, routePath string) string {
	method = strings.ToUpper(strings.TrimSpace(method))
	p := strings.TrimSpace(routePath)
	if idx := strings.IndexByte(p, '?'); idx >= 0 {
		p = p[:idx]
	}
	p = strings.TrimPrefix(p, "/api/v1")
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	p = path.Clean(p)
	segs := strings.Split(p, "/")
	for i, s := range segs {
		if (strings.HasPrefix(s, "{") && strings.HasSuffix(s, "}")) || strings.HasPrefix(s, ":") || strings.HasPrefix(s, "${") {
			segs[i] = "{}"
		}
	}
	return method + " " + strings.Join(segs, "/")
}

func joinRoutePath(prefix, sub string) string {
	if prefix == "" {
		return sub
	}
	return strings.TrimRight(prefix, "/") + "/" + strings.TrimLeft(sub, "/")
}

func extractGoStringLit(expr ast.Expr) string {
	lit, ok := expr.(*ast.BasicLit)
	if !ok || lit.Kind != token.STRING {
		return ""
	}
	return strings.Trim(lit.Value, "\"`")
}

func extractHandlerName(expr ast.Expr, recvType string) string {
	switch e := expr.(type) {
	case *ast.SelectorExpr:
		if recvType != "" {
			return recvType + "." + e.Sel.Name
		}
		return e.Sel.Name
	case *ast.Ident:
		return e.Name
	case *ast.CallExpr:
		// e.g. middlewareWrap(c.handler)
		if len(e.Args) > 0 {
			if inner := extractHandlerName(e.Args[0], recvType); inner != "" {
				return inner
			}
		}
		return extractHandlerName(e.Fun, recvType)
	default:
		return ""
	}
}

func chiRecvTypeName(expr ast.Expr) string {
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	if id, ok := expr.(*ast.Ident); ok {
		return id.Name
	}
	return ""
}
