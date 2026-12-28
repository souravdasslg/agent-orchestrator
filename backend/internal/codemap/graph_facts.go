// Fork addition (Map): node and edge constructors shared by full builds and incremental refreshes.
package codemap

import (
	"encoding/json"
	"path"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/rules"
)

// routeMeta is the stored JSON of a route node.
type routeMeta struct {
	Handler string `json:"handler"`
	Method  string `json:"method"`
	Path    string `json:"path"`
}

// queryMeta is the stored JSON of a query node. ComputeTrace searches it as text for "isWrite":true.
type queryMeta struct {
	IsWrite bool   `json:"isWrite"`
	Kind    string `json:"kind"`
	Table   string `json:"table"`
	Verb    string `json:"verb"`
}

func newEdge(kind EdgeKind, fromID, toID string, prec Precision, source string, ev EvidenceRecord) EdgeRecord {
	return EdgeRecord{
		Kind:      kind,
		FromID:    fromID,
		ToID:      toID,
		Count:     1,
		Precision: prec,
		Source:    source,
		Evidence:  []EvidenceRecord{ev},
	}
}

func fileNode(f FileRecord, layer string) NodeRecord {
	return NodeRecord{
		ID:        "file:" + f.Path,
		Kind:      NodeKindFile,
		Name:      path.Base(f.Path),
		Path:      f.Path,
		LineStart: 1,
		LineEnd:   f.Lines,
		Precision: PrecisionResolved,
		Source:    f.Language,
		Pkg:       f.Pkg,
		GroupID:   f.GroupID,
		Layer:     layer,
	}
}

func packageNode(pkg, groupID, layer, language string, files, lines int, filePaths []string) NodeRecord {
	metaBytes, _ := json.Marshal(map[string]any{"files": files, "lines": lines, "language": language})
	return NodeRecord{
		ID:        "pkg:" + pkg,
		Kind:      NodeKindPackage,
		Name:      pkg,
		Path:      repoDirForPackage(pkg, filePaths),
		LineStart: 1,
		LineEnd:   lines,
		Precision: PrecisionResolved,
		Source:    language,
		Pkg:       pkg,
		GroupID:   groupID,
		Layer:     layer,
		MetaJSON:  string(metaBytes),
	}
}

func symbolNode(f registry.ExtractedFile, s registry.ExtractedSymbol, pkg, groupID, layer string) NodeRecord {
	metaBytes, _ := json.Marshal(map[string]any{"symbolKind": s.Kind, "signature": s.Signature, "exported": s.Exported})
	return NodeRecord{
		ID:        symbolNodeID(f.Language, f.Package, f.Path, s.Name),
		Kind:      NodeKindSymbol,
		Name:      s.Name,
		Path:      f.Path,
		LineStart: s.LineStart,
		LineEnd:   s.LineEnd,
		Precision: PrecisionResolved,
		Source:    f.Language,
		Pkg:       pkg,
		GroupID:   groupID,
		Layer:     layer,
		MetaJSON:  string(metaBytes),
	}
}

func importEdges(f registry.ExtractedFile, fileExists func(string) bool) []EdgeRecord {
	var out []EdgeRecord
	for _, imp := range f.Imports {
		if imp.External || imp.Resolved == "" {
			continue
		}
		if f.Language == "go" {
			out = append(out, newEdge(EdgeKindImport, "pkg:"+f.Package, "pkg:"+imp.Resolved, PrecisionResolved, "go/ast", EvidenceRecord{
				FilePath: f.Path,
				Line:     imp.Line,
				Detail:   "imports " + imp.Resolved,
			}))
			continue
		}
		toID := "file:" + imp.Resolved
		if !fileExists(imp.Resolved) {
			toID = "pkg:" + imp.Resolved
		}
		out = append(out, newEdge(EdgeKindImport, "file:"+f.Path, toID, Precision(imp.Precision), f.Language, EvidenceRecord{
			FilePath: f.Path,
			Line:     imp.Line,
			Detail:   "imports " + imp.RawPath,
		}))
	}
	return out
}

func storeQueryEdge(sc rules.StoreQueryCall) EdgeRecord {
	fromID := symbolNodeID("go", sc.StorePkg, sc.FilePath, sc.StoreSymbol)
	if sc.StoreSymbol == "" {
		fromID = "file:" + sc.FilePath
	}
	return newEdge(EdgeKindQuery, fromID, "query:"+sc.QueryName, PrecisionResolved, "sqlc-store", EvidenceRecord{
		FilePath: sc.FilePath,
		Line:     sc.Line,
		Detail:   "calls " + sc.QueryName,
	})
}

func (idx *symbolIndex) apiClientEdge(am rules.APIClientMatch) EdgeRecord {
	fromID := "file:" + am.FromFile
	if am.CallerSymbol != "" {
		if id, ok := idx.fileSymID[am.FromFile+"::"+am.CallerSymbol]; ok {
			fromID = id
		} else {
			fromID = symbolNodeID("typescript", path.Dir(am.FromFile), am.FromFile, am.CallerSymbol)
		}
	}
	return newEdge(EdgeKindHTTP, fromID, "route:"+am.Route.NormalizedKey, PrecisionResolved, "api-client", EvidenceRecord{
		FilePath: am.FromFile,
		Line:     am.Line,
		Detail:   am.Method + " " + am.RawPath,
	})
}

func ipcRendererEdge(channel, rendererFile string, line int) EdgeRecord {
	return newEdge(EdgeKindIPC, "file:"+rendererFile, "ipc:"+channel, PrecisionResolved, "electron-ipc", EvidenceRecord{
		FilePath: rendererFile,
		Line:     line,
		Detail:   "IPC " + channel,
	})
}

func outsideFacts(om rules.OutsideMatch, hasNode func(id string) bool) (NodeRecord, EdgeRecord) {
	node := NodeRecord{
		ID:        om.OutsideID,
		Kind:      NodeKindOutside,
		Name:      om.OutsideName,
		Path:      om.Detail,
		Precision: PrecisionResolved,
		Source:    "outside-catalogue",
		GroupID:   "outside",
		Layer:     "outside",
	}
	fromID := "pkg:" + om.FromPkg
	if !hasNode(fromID) {
		fromID = "file:" + om.FromFile
	}
	return node, newEdge(EdgeKindOutside, fromID, om.OutsideID, PrecisionResolved, "outside-catalogue", EvidenceRecord{
		FilePath: om.FromFile,
		Line:     om.Line,
		Detail:   om.Evidence,
	})
}
