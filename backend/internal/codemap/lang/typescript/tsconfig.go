// Fork addition (Map): TypeScript/JavaScript import resolver supporting relative paths,
// tsconfig.json baseUrl/paths, and package.json workspaces.
package typescript

import (
	"encoding/json"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

type tsConfigRule struct {
	prefix      string
	suffix      string
	hasWildcard bool
	targets     []string
}

type tsConfigEntry struct {
	relDir  string // e.g. "frontend" or ""
	baseURL string // relative to repo root
	rules   []tsConfigRule
}

// Resolver maps raw TS/JS import specifiers to repo-relative file paths.
type Resolver struct {
	root       string
	knownFiles map[string]bool
	configs    []tsConfigEntry
	workspaces map[string]string // packageName -> repo-relative entry file or dir
}

// NewResolver loads tsconfig.json and package.json workspace mappings for root.
func NewResolver(root string, repoFiles []string) *Resolver {
	r := &Resolver{
		root:       root,
		knownFiles: make(map[string]bool, len(repoFiles)),
		workspaces: map[string]string{},
	}
	for _, f := range repoFiles {
		r.knownFiles[filepath.ToSlash(f)] = true
	}
	r.loadTSConfigs()
	r.loadWorkspaces()
	return r
}

func (r *Resolver) loadTSConfigs() {
	candidates := []string{"tsconfig.json", "frontend/tsconfig.json", "packages/product-ui/tsconfig.json"}
	// Also scan one level down under packages/ or apps/ if present.
	for _, parent := range []string{"packages", "apps", "web", "client"} {
		entries, err := os.ReadDir(filepath.Join(r.root, parent))
		if err != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() {
				candidates = append(candidates, path.Join(parent, e.Name(), "tsconfig.json"))
			}
		}
	}
	seen := map[string]bool{}
	for _, relCfg := range candidates {
		if seen[relCfg] {
			continue
		}
		seen[relCfg] = true
		abs := filepath.Join(r.root, filepath.FromSlash(relCfg))
		raw, err := os.ReadFile(abs)
		if err != nil {
			continue
		}
		var parsed struct {
			CompilerOptions struct {
				BaseURL string              `json:"baseUrl"`
				Paths   map[string][]string `json:"paths"`
			} `json:"compilerOptions"`
		}
		cleaned := stripJSONCommentsAndTrailingCommas(raw)
		if err := json.Unmarshal(cleaned, &parsed); err != nil {
			continue
		}
		relDir := path.Dir(relCfg)
		if relDir == "." {
			relDir = ""
		}
		baseURL := relDir
		if parsed.CompilerOptions.BaseURL != "" {
			baseURL = path.Clean(path.Join(relDir, parsed.CompilerOptions.BaseURL))
			if baseURL == "." {
				baseURL = ""
			}
		}
		entry := tsConfigEntry{relDir: relDir, baseURL: baseURL}
		for pattern, targets := range parsed.CompilerOptions.Paths {
			idx := strings.Index(pattern, "*")
			rule := tsConfigRule{targets: targets}
			if idx >= 0 {
				rule.hasWildcard = true
				rule.prefix = pattern[:idx]
				rule.suffix = pattern[idx+1:]
			} else {
				rule.prefix = pattern
			}
			entry.rules = append(entry.rules, rule)
		}
		sort.Slice(entry.rules, func(i, j int) bool {
			if len(entry.rules[i].prefix) != len(entry.rules[j].prefix) {
				return len(entry.rules[i].prefix) > len(entry.rules[j].prefix)
			}
			return !entry.rules[i].hasWildcard && entry.rules[j].hasWildcard
		})
		r.configs = append(r.configs, entry)
	}
	// Longest relDir first so sub-package tsconfig takes precedence over root.
	sort.Slice(r.configs, func(i, j int) bool {
		return len(r.configs[i].relDir) > len(r.configs[j].relDir)
	})
}

func (r *Resolver) loadWorkspaces() {
	rootPkg := filepath.Join(r.root, "package.json")
	raw, err := os.ReadFile(rootPkg)
	var patterns []string
	if err == nil {
		var pkg struct {
			Workspaces any `json:"workspaces"`
		}
		if json.Unmarshal(raw, &pkg) == nil {
			switch w := pkg.Workspaces.(type) {
			case []any:
				for _, item := range w {
					if s, ok := item.(string); ok {
						patterns = append(patterns, s)
					}
				}
			case map[string]any:
				if pkgs, ok := w["packages"].([]any); ok {
					for _, item := range pkgs {
						if s, ok := item.(string); ok {
							patterns = append(patterns, s)
						}
					}
				}
			}
		}
	}
	// Also inspect packages/* even if root package.json doesn't declare workspaces.
	patterns = append(patterns, "packages/*")

	seenDir := map[string]bool{}
	for _, pat := range patterns {
		matches, err := filepath.Glob(filepath.Join(r.root, filepath.FromSlash(pat)))
		if err != nil {
			continue
		}
		for _, m := range matches {
			relDir, err := filepath.Rel(r.root, m)
			if err != nil {
				continue
			}
			relDir = filepath.ToSlash(relDir)
			if seenDir[relDir] {
				continue
			}
			seenDir[relDir] = true
			pkgRaw, err := os.ReadFile(filepath.Join(m, "package.json"))
			if err != nil {
				continue
			}
			var ws struct {
				Name   string `json:"name"`
				Main   string `json:"main"`
				Module string `json:"module"`
				Source string `json:"source"`
			}
			if json.Unmarshal(pkgRaw, &ws) != nil || ws.Name == "" {
				continue
			}
			entry := ws.Source
			if entry == "" {
				entry = ws.Module
			}
			if entry == "" {
				entry = ws.Main
			}
			if entry != "" {
				r.workspaces[ws.Name] = path.Clean(path.Join(relDir, entry))
			} else {
				r.workspaces[ws.Name] = path.Clean(path.Join(relDir, "src/index.ts"))
			}
		}
	}
}

// Resolve resolves specifier imported from fromRelFile.
// Returns (resolvedRepoRelPath, isExternal).
func (r *Resolver) Resolve(fromRelFile, specifier string) (string, bool) {
	specifier = strings.TrimSpace(specifier)
	if specifier == "" {
		return "", true
	}
	// Strip query/hash suffix like ?raw or ?url.
	if idx := strings.IndexAny(specifier, "?#"); idx >= 0 {
		specifier = specifier[:idx]
	}

	// 1. Relative path
	if strings.HasPrefix(specifier, "./") || strings.HasPrefix(specifier, "../") || specifier == "." || specifier == ".." {
		baseDir := path.Dir(filepath.ToSlash(fromRelFile))
		joined := path.Clean(path.Join(baseDir, specifier))
		if target, ok := r.probeFile(joined); ok {
			return target, false
		}
		return joined, false
	}

	// 2. tsconfig paths / baseUrl
	for _, cfg := range r.configs {
		if cfg.relDir != "" && !strings.HasPrefix(fromRelFile, cfg.relDir+"/") {
			continue
		}
		for _, rule := range cfg.rules {
			var mid string
			if !rule.hasWildcard {
				if specifier != rule.prefix {
					continue
				}
			} else {
				if len(specifier) < len(rule.prefix)+len(rule.suffix) ||
					!strings.HasPrefix(specifier, rule.prefix) ||
					!strings.HasSuffix(specifier, rule.suffix) {
					continue
				}
				mid = specifier[len(rule.prefix) : len(specifier)-len(rule.suffix)]
			}
			var fallback string
			for _, t := range rule.targets {
				mapped := t
				if rule.hasWildcard {
					mapped = strings.Replace(t, "*", mid, 1)
				}
				joined := path.Clean(path.Join(cfg.baseURL, mapped))
				if target, ok := r.probeFile(joined); ok {
					return target, false
				}
				if fallback == "" {
					fallback = joined
				}
			}
			if fallback != "" {
				return fallback, false
			}
		}
		if cfg.baseURL != "" {
			joined := path.Clean(path.Join(cfg.baseURL, specifier))
			if target, ok := r.probeFile(joined); ok {
				return target, false
			}
		}
	}

	// 3. Workspace packages
	for wsName, entry := range r.workspaces {
		if specifier == wsName {
			if target, ok := r.probeFile(entry); ok {
				return target, false
			}
			return entry, false
		}
		if strings.HasPrefix(specifier, wsName+"/") {
			sub := strings.TrimPrefix(specifier, wsName+"/")
			wsDir := path.Dir(entry)
			joined := path.Clean(path.Join(wsDir, sub))
			if target, ok := r.probeFile(joined); ok {
				return target, false
			}
			// Try from package root
			pkgRoot := wsDir
			pkgRoot = strings.TrimSuffix(pkgRoot, "/src")
			joined = path.Clean(path.Join(pkgRoot, sub))
			if target, ok := r.probeFile(joined); ok {
				return target, false
			}
			return joined, false
		}
	}

	return "", true
}

func (r *Resolver) probeFile(candidate string) (string, bool) {
	candidate = strings.TrimPrefix(path.Clean(candidate), "./")
	if r.knownFiles[candidate] {
		return candidate, true
	}
	// TS allows importing .js that resolves to .ts/.tsx
	if strings.HasSuffix(candidate, ".js") || strings.HasSuffix(candidate, ".mjs") {
		stem := strings.TrimSuffix(strings.TrimSuffix(candidate, ".mjs"), ".js")
		for _, ext := range []string{".ts", ".tsx", ".mts", ".js", ".jsx"} {
			if r.knownFiles[stem+ext] {
				return stem + ext, true
			}
		}
	}
	exts := []string{".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"}
	for _, ext := range exts {
		if r.knownFiles[candidate+ext] {
			return candidate + ext, true
		}
	}
	return "", false
}

// stripJSONCommentsAndTrailingCommas handles tsconfig.json JSONC syntax safely.
func stripJSONCommentsAndTrailingCommas(src []byte) []byte {
	var out strings.Builder
	out.Grow(len(src))
	inString := false
	escaped := false
	for i := 0; i < len(src); i++ {
		c := src[i]
		if inString {
			out.WriteByte(c)
			if escaped {
				escaped = false
			} else if c == '\\' {
				escaped = true
			} else if c == '"' {
				inString = false
			}
			continue
		}
		if c == '"' {
			inString = true
			out.WriteByte(c)
			continue
		}
		if c == '/' && i+1 < len(src) {
			if src[i+1] == '/' {
				for i < len(src) && src[i] != '\n' {
					i++
				}
				if i < len(src) {
					out.WriteByte('\n')
				}
				continue
			}
			if src[i+1] == '*' {
				i += 2
				for i+1 < len(src) && (src[i] != '*' || src[i+1] != '/') {
					i++
				}
				i++
				continue
			}
		}
		out.WriteByte(c)
	}
	// Remove trailing commas before } or ]
	s := out.String()
	var clean strings.Builder
	clean.Grow(len(s))
	inString = false
	escaped = false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if inString {
			clean.WriteByte(c)
			if escaped {
				escaped = false
			} else if c == '\\' {
				escaped = true
			} else if c == '"' {
				inString = false
			}
			continue
		}
		if c == '"' {
			inString = true
			clean.WriteByte(c)
			continue
		}
		if c == ',' {
			j := i + 1
			for j < len(s) && (s[j] == ' ' || s[j] == '\t' || s[j] == '\r' || s[j] == '\n') {
				j++
			}
			if j < len(s) && (s[j] == '}' || s[j] == ']') {
				continue
			}
		}
		clean.WriteByte(c)
	}
	return []byte(clean.String())
}
