// Fork addition (Map): architectural layer definitions, default/user folder rules,
// glob matching, and group/layer rollup calculation.
package codemap

import (
	"context"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

// LargeRepoPackageThreshold triggers folder-grouped overview mode when exceeded.
const LargeRepoPackageThreshold = 400

// LayerDef describes one horizontal band on the map.
type LayerDef struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
	Order int    `json:"order"`
}

// DefaultLayers are the canonical top-to-bottom architectural bands matching the approved boards.
var DefaultLayers = []LayerDef{
	{ID: "renderer", Name: "Renderer", Color: "#5cc8e8", Order: 0},
	{ID: "desktop", Name: "Desktop", Color: "#a993f5", Order: 1},
	{ID: "entry", Name: "Entry points", Color: "#62cf9c", Order: 2},
	{ID: "services", Name: "Services", Color: "#f08cb0", Order: 3},
	{ID: "adapters", Name: "Adapters", Color: "#d9bb8c", Order: 4},
	{ID: "storage", Name: "Storage", Color: "#8eabd2", Order: 5},
	{ID: "core", Name: "Core", Color: "#c9ced6", Order: 6},
}

func lookupLayerDef(layer string) (LayerDef, bool) {
	low := strings.ToLower(strings.TrimSpace(layer))
	for _, l := range DefaultLayers {
		if l.ID == low || strings.EqualFold(l.Name, low) {
			return l, true
		}
	}
	return LayerDef{}, false
}

// LayerOrder returns the rank (0=top, 6=bottom) for a layer ID or display name.
func LayerOrder(layer string) int {
	if l, ok := lookupLayerDef(layer); ok {
		return l.Order
	}
	return 6
}

// NormalizeLayerID converts a layer ID or display name to its canonical layer ID.
func NormalizeLayerID(layer string) string {
	if l, ok := lookupLayerDef(layer); ok {
		return l.ID
	}
	return "core"
}

// DefaultLayerRules returns built-in generic folder glob rules matching common repository structures.
func DefaultLayerRules() []LayerRule {
	return []LayerRule{
		// Renderer / UI layer
		{Glob: "frontend/src/renderer/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "frontend/src/api/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "renderer/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 45},
		{Glob: "api/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 40},
		{Glob: "**/components/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/routes/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/hooks/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/stores/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/views/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/pages/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/screens/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/widgets/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/presentation/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/features/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/ui/**", Layer: "renderer", Origin: LayerRuleDefault, Priority: 25},

		// Desktop / Electron layer
		{Glob: "frontend/src/main/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 55},
		{Glob: "frontend/src/preload/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 55},
		{Glob: "frontend/src/shared/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 55},
		{Glob: "frontend/src/browser-extension/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 55},
		{Glob: "main/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 45},
		{Glob: "preload/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 45},
		{Glob: "shared/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 45},
		{Glob: "browser-extension/**", Layer: "desktop", Origin: LayerRuleDefault, Priority: 45},

		// Entry points
		{Glob: "internal/httpd/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/cli/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/daemon/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/mcpserver/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/mobilebridge/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "cmd/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 45},
		{Glob: "**/httpd/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/cli/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/daemon/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/server/controllers/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/api/controllers/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "backend/**/controllers/**", Layer: "entry", Origin: LayerRuleDefault, Priority: 30},

		// Services
		{Glob: "internal/service/**", Layer: "services", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/session_manager/**", Layer: "services", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/observe/**", Layer: "services", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/review/**", Layer: "services", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/lifecycle/**", Layer: "services", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/devices/**", Layer: "services", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "**/service/**", Layer: "services", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/services/**", Layer: "services", Origin: LayerRuleDefault, Priority: 35},

		// Adapters
		{Glob: "internal/adapters/**", Layer: "adapters", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "**/adapters/**", Layer: "adapters", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/providers/**", Layer: "adapters", Origin: LayerRuleDefault, Priority: 30},

		// Storage
		{Glob: "internal/storage/**", Layer: "storage", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "**/storage/**", Layer: "storage", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/store/**", Layer: "storage", Origin: LayerRuleDefault, Priority: 35},
		{Glob: "**/db/**", Layer: "storage", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/queries/**", Layer: "storage", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/migrations/**", Layer: "storage", Origin: LayerRuleDefault, Priority: 30},

		// Core
		{Glob: "internal/domain/**", Layer: "core", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/ports/**", Layer: "core", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/errors/**", Layer: "core", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "internal/process/**", Layer: "core", Origin: LayerRuleDefault, Priority: 50},
		{Glob: "**/domain/**", Layer: "core", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/ports/**", Layer: "core", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/errors/**", Layer: "core", Origin: LayerRuleDefault, Priority: 30},
		{Glob: "**/core/**", Layer: "core", Origin: LayerRuleDefault, Priority: 25},
		{Glob: "**/models/**", Layer: "core", Origin: LayerRuleDefault, Priority: 25},
	}
}

// MatchLayerRule evaluates rules in priority order (user rules always win over defaults)
// and returns (layerID, matchedRuleGlob, origin).
func MatchLayerRule(target string, rules []LayerRule) (string, string, LayerRuleOrigin) {
	clean := strings.TrimPrefix(filepath.ToSlash(target), "./")
	// Check user rules first, then defaults.
	for _, wantOrigin := range []LayerRuleOrigin{LayerRuleUser, LayerRuleDefault} {
		for _, r := range rules {
			if r.Origin != wantOrigin {
				continue
			}
			if matchFolderGlob(r.Glob, clean) {
				return NormalizeLayerID(r.Layer), r.Glob, r.Origin
			}
		}
	}
	return "core", "", LayerRuleDefault
}

// layerOf returns the layer of a group, or of the file path when no rule matches the group, and the rule that decided it.
func layerOf(groupID, relPath string, rules []LayerRule) (layer, glob string, origin LayerRuleOrigin) {
	if layer, glob, origin = MatchLayerRule(groupID, rules); glob == "" {
		return MatchLayerRule(relPath, rules)
	}
	return layer, glob, origin
}

// matchFolderGlob supports ** recursive prefixes/suffixes, exact group prefixes, and standard path.Match.
func matchFolderGlob(pattern, target string) bool {
	pattern = strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(pattern)), "./")
	target = strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(target)), "./")
	if pattern == "" || target == "" {
		return false
	}
	if pattern == target {
		return true
	}
	// Pattern "foo/**" matches "foo" and "foo/anything/..."
	if strings.HasSuffix(pattern, "/**") && !strings.HasPrefix(pattern, "**/") {
		prefix := strings.TrimSuffix(pattern, "/**")
		return target == prefix || strings.HasPrefix(target, prefix+"/")
	}
	// Pattern "**/seg/**" matches any path containing segment "seg"
	if strings.HasPrefix(pattern, "**/") && strings.HasSuffix(pattern, "/**") {
		seg := strings.TrimSuffix(strings.TrimPrefix(pattern, "**/"), "/**")
		if seg == "" {
			return true
		}
		return target == seg ||
			strings.HasPrefix(target, seg+"/") ||
			strings.HasSuffix(target, "/"+seg) ||
			strings.Contains(target, "/"+seg+"/")
	}
	// Pattern "**/tail" matches exact or suffix "/tail"
	if strings.HasPrefix(pattern, "**/") {
		tail := strings.TrimPrefix(pattern, "**/")
		return target == tail || strings.HasSuffix(target, "/"+tail)
	}
	ok, _ := path.Match(pattern, target)
	return ok
}

// GroupIDForPath derives the overview group ID and package path for a repo-relative file path.
func GroupIDForPath(relPath, lang, goModDir string) (groupID, pkgPath string) {
	slash := filepath.ToSlash(strings.TrimPrefix(relPath, "./"))
	switch lang {
	case "go":
		trimmed := slash
		if goModDir != "" {
			trimmed = strings.TrimPrefix(slash, goModDir+"/")
		}
		dir := path.Dir(trimmed)
		if dir == "." || dir == "" {
			return "(root)", "(root)"
		}
		parts := strings.Split(dir, "/")
		if len(parts) >= 2 && (parts[0] == "internal" || parts[0] == "pkg" || parts[0] == "cmd") {
			return parts[0] + "/" + parts[1], dir
		}
		return parts[0], dir

	case "typescript", "tsx", "javascript":
		if strings.HasPrefix(slash, "frontend/src/") {
			sub := strings.TrimPrefix(slash, "frontend/src/")
			dir := path.Dir(sub)
			if dir == "." || dir == "" {
				base := path.Base(sub)
				if strings.HasPrefix(base, "main") {
					return "main", "main"
				}
				if strings.Contains(base, "preload") {
					return "preload", "preload"
				}
				return "(entry)", "(entry)"
			}
			parts := strings.Split(dir, "/")
			if parts[0] == "renderer" && len(parts) >= 2 {
				return "renderer/" + parts[1], dir
			}
			return parts[0], dir
		}
		dir := path.Dir(slash)
		if dir == "." || dir == "" {
			return "(root)", "(root)"
		}
		parts := strings.Split(dir, "/")
		if len(parts) >= 2 {
			return parts[0] + "/" + parts[1], dir
		}
		return parts[0], dir

	case "sql":
		if strings.Contains(slash, "internal/storage") {
			return "internal/storage", path.Dir(strings.TrimPrefix(slash, "backend/"))
		}
		dir := path.Dir(slash)
		if dir == "." {
			return "sql", "sql"
		}
		return dir, dir

	default:
		dir := path.Dir(slash)
		if dir == "." || dir == "" {
			return "(root)", "(root)"
		}
		parts := strings.Split(dir, "/")
		if len(parts) >= 2 {
			return parts[0] + "/" + parts[1], dir
		}
		return parts[0], dir
	}
}

func repoDirForGroup(groupID string, filePaths []string) string {
	return repoDirFor(groupID, filePaths, func(d string) string {
		if d == groupID || strings.HasPrefix(d, groupID+"/") {
			return groupID
		}
		if strings.HasSuffix(d, "/"+groupID) {
			return d
		}
		if idx := strings.Index(d, "/"+groupID+"/"); idx >= 0 {
			return d[:idx+1+len(groupID)]
		}
		return ""
	})
}

func repoDirForPackage(pkg string, filePaths []string) string {
	return repoDirFor(pkg, filePaths, func(d string) string {
		if d == pkg || strings.HasSuffix(d, "/"+pkg) {
			return d
		}
		return ""
	})
}

// repoDirFor returns the first directory match accepts, or the files' common directory.
func repoDirFor(id string, filePaths []string, match func(dir string) string) string {
	if len(filePaths) == 0 {
		return id
	}
	named := id != "" && !strings.HasPrefix(id, "(")
	dirs := make([]string, 0, len(filePaths))
	for _, fp := range filePaths {
		d := path.Dir(filepath.ToSlash(fp))
		if named {
			if m := match(d); m != "" {
				return m
			}
		}
		dirs = append(dirs, d)
	}
	return commonDirPrefix(dirs)
}

func commonDirPrefix(dirs []string) string {
	split := func(d string) []string {
		if d == "." {
			return nil
		}
		return strings.Split(d, "/")
	}
	prefix := split(dirs[0])
	for _, d := range dirs[1:] {
		parts := split(d)
		n := min(len(prefix), len(parts))
		i := 0
		for i < n && prefix[i] == parts[i] {
			i++
		}
		prefix = prefix[:i]
	}
	if len(prefix) == 0 {
		return "."
	}
	return strings.Join(prefix, "/")
}

// importNodes returns the package and file nodes, the two ends an import edge can have, by id.
func importNodes(ctx context.Context, st *Store) (map[string]NodeRecord, error) {
	nodes := map[string]NodeRecord{}
	for _, kind := range []NodeKind{NodeKindPackage, NodeKindFile} {
		list, err := st.ListNodes(ctx, kind, "", "")
		if err != nil {
			return nodes, err
		}
		for _, n := range list {
			nodes[n.ID] = n
		}
	}
	return nodes, nil
}

// RecomputeRollups re-applies layer rules to all stored nodes and rebuilds group & layer rollups.
func RecomputeRollups(ctx context.Context, st *Store) error {
	rules, err := st.ListLayerRules(ctx)
	if err != nil {
		return err
	}
	if len(rules) == 0 {
		rules = DefaultLayerRules()
		if err := st.ReplaceLayerRules(ctx, LayerRuleDefault, rules); err != nil {
			return err
		}
	}

	files, err := st.ListFiles(ctx)
	if err != nil {
		return err
	}
	groupLayer := map[string]string{}
	for _, f := range files {
		if f.GroupID == "" {
			continue
		}
		if _, seen := groupLayer[f.GroupID]; !seen {
			groupLayer[f.GroupID], _, _ = layerOf(f.GroupID, f.Path, rules)
		}
	}
	if err := st.UpdateNodeLayers(ctx, groupLayer); err != nil {
		return err
	}

	nodes, err := importNodes(ctx, st)
	if err != nil {
		return err
	}
	importEdges, err := st.ListEdges(ctx, "", "", EdgeKindImport)
	if err != nil {
		return err
	}

	// Count distinct importing packages (for Go) or files (for TS) per (fromGroup, toGroup).
	type pair struct{ from, to string }
	groupEdgePkgs := map[pair]map[string]bool{}
	for _, e := range importEdges {
		fg := nodes[e.FromID].GroupID
		tg := nodes[e.ToID].GroupID
		if fg == "" || tg == "" || fg == tg {
			continue
		}
		k := pair{fg, tg}
		if groupEdgePkgs[k] == nil {
			groupEdgePkgs[k] = map[string]bool{}
		}
		srcKey := nodes[e.FromID].Pkg
		if srcKey == "" {
			srcKey = e.FromID
		}
		groupEdgePkgs[k][srcKey] = true
	}

	var rollups []RollupRecord
	layerCounts := map[pair]int{}
	for k, srcs := range groupEdgePkgs {
		cnt := len(srcs)
		fl := groupLayer[k.from]
		tl := groupLayer[k.to]
		upward := LayerOrder(tl) < LayerOrder(fl)
		rollups = append(rollups, RollupRecord{
			Scope:  "group",
			FromID: k.from,
			ToID:   k.to,
			Kind:   EdgeKindImport,
			Count:  cnt,
			Upward: upward,
		})
		if fl != "" && tl != "" && fl != tl {
			layerCounts[pair{fl, tl}] += cnt
		}
	}
	for lk, cnt := range layerCounts {
		rollups = append(rollups, RollupRecord{
			Scope:  "layer",
			FromID: lk.from,
			ToID:   lk.to,
			Kind:   EdgeKindImport,
			Count:  cnt,
			Upward: LayerOrder(lk.to) < LayerOrder(lk.from),
		})
	}

	// Also add HTTP rollup count (api client -> httpd) when routes exist.
	routes, err := st.ListNodes(ctx, NodeKindRoute, "", "")
	if err != nil {
		return err
	}
	if len(routes) > 0 {
		rollups = append(rollups, RollupRecord{
			Scope:  "group",
			FromID: "api",
			ToID:   "internal/httpd",
			Kind:   EdgeKindHTTP,
			Count:  len(routes),
			Upward: false,
		})
	}

	sort.Slice(rollups, func(i, j int) bool {
		if rollups[i].Scope != rollups[j].Scope {
			return rollups[i].Scope < rollups[j].Scope
		}
		if rollups[i].Count != rollups[j].Count {
			return rollups[i].Count > rollups[j].Count
		}
		return rollups[i].FromID+rollups[i].ToID < rollups[j].FromID+rollups[j].ToID
	})
	return st.ReplaceRollups(ctx, rollups)
}
