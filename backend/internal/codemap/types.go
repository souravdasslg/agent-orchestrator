// Fork addition (Map): shared domain types for the codemap index and queries.
package codemap

// Precision marks how an edge or node fact was determined.
type Precision string

// Supported precision levels for codemap graph facts.
const (
	PrecisionResolved  Precision = "resolved"
	PrecisionSyntactic Precision = "syntactic"
)

// NodeKind classifies nodes in the codemap graph.
type NodeKind string

// Supported codemap graph node kinds.
const (
	NodeKindFile     NodeKind = "file"
	NodeKindPackage  NodeKind = "package"
	NodeKindSymbol   NodeKind = "symbol"
	NodeKindRoute    NodeKind = "route"
	NodeKindIPC      NodeKind = "ipc"
	NodeKindTable    NodeKind = "table"
	NodeKindQuery    NodeKind = "query"
	NodeKindOutside  NodeKind = "outside"
	NodeKindUIAction NodeKind = "ui_action"
)

// EdgeKind classifies directed edges in the codemap graph.
type EdgeKind string

// Supported codemap graph edge kinds.
const (
	EdgeKindImport  EdgeKind = "import"
	EdgeKindCall    EdgeKind = "call"
	EdgeKindRoute   EdgeKind = "route"
	EdgeKindHTTP    EdgeKind = "http"
	EdgeKindIPC     EdgeKind = "ipc"
	EdgeKindRead    EdgeKind = "read"
	EdgeKindWrite   EdgeKind = "write"
	EdgeKindQuery   EdgeKind = "query"
	EdgeKindOutside EdgeKind = "outside"
)

// LayerRuleOrigin distinguishes user-defined rules from built-in defaults.
type LayerRuleOrigin string

// Supported layer rule origins.
const (
	LayerRuleDefault LayerRuleOrigin = "default"
	LayerRuleUser    LayerRuleOrigin = "user"
)

// FileRecord describes one indexed file in the checkout.
type FileRecord struct {
	Path     string `json:"path"`
	Language string `json:"language"`
	Hash     string `json:"hash"`
	Lines    int    `json:"lines"`
	Parsed   bool   `json:"parsed"`
	GroupID  string `json:"groupId"`
	Pkg      string `json:"pkg"`
}

// NodeRecord describes a symbol, file, package, route, table, query, IPC, or external system.
type NodeRecord struct {
	ID        string    `json:"id"`
	Kind      NodeKind  `json:"kind"`
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	LineStart int       `json:"lineStart"`
	LineEnd   int       `json:"lineEnd"`
	Precision Precision `json:"precision"`
	Source    string    `json:"source"`
	Pkg       string    `json:"pkg"`
	GroupID   string    `json:"groupId"`
	Layer     string    `json:"layer"`
	MetaJSON  string    `json:"metaJson,omitempty"`
}

// EvidenceRecord points to a concrete file:line supporting an edge.
type EvidenceRecord struct {
	FilePath string `json:"filePath"`
	Line     int    `json:"line"`
	Detail   string `json:"detail"`
}

// EdgeRecord represents an aggregated directed relationship between two nodes.
type EdgeRecord struct {
	ID        int64            `json:"id,omitempty"`
	Kind      EdgeKind         `json:"kind"`
	FromID    string           `json:"fromId"`
	ToID      string           `json:"toId"`
	Count     int              `json:"count"`
	Precision Precision        `json:"precision"`
	Source    string           `json:"source"`
	Evidence  []EvidenceRecord `json:"evidence,omitempty"`
}

// RollupRecord stores aggregated counts between groups or layers.
type RollupRecord struct {
	Scope  string   `json:"scope"` // "group" or "layer"
	FromID string   `json:"fromId"`
	ToID   string   `json:"toId"`
	Kind   EdgeKind `json:"kind"`
	Count  int      `json:"count"`
	Upward bool     `json:"upward"`
}

// LayerRule maps a folder glob to a named architectural layer.
type LayerRule struct {
	Glob     string          `json:"glob"`
	Layer    string          `json:"layer"`
	Origin   LayerRuleOrigin `json:"origin"`
	Priority int             `json:"priority"`
}

// SearchHit is one ranked result returned from codemap FTS5 search.
type SearchHit struct {
	NodeID    string   `json:"nodeId"`
	Kind      NodeKind `json:"kind"`
	Name      string   `json:"name"`
	Path      string   `json:"path"`
	LineStart int      `json:"lineStart"`
	Pkg       string   `json:"pkg"`
	GroupID   string   `json:"groupId"`
	Layer     string   `json:"layer"`
	Rank      float64  `json:"rank"`
}
