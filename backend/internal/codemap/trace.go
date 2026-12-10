// Fork addition (Map): shortest-path lane-ordered request trace engine over call, HTTP,
// route, IPC, query, and SQL table edges.
package codemap

import (
	"context"
	"encoding/json"
	"fmt"
	"path"
	"sort"
	"strings"
)

var traceLaneOrder = map[string]int{
	"renderer": 0,
	"desktop":  1,
	"entry":    2,
	"services": 3,
	"storage":  4,
	"database": 5,
}

// Trace computes an end-to-end trace starting from (or passing through) from toward to.
func (s *Service) Trace(ctx context.Context, projectID, checkout, from, to string) (TraceResponse, error) {
	entry, _, err := s.resolveEntry(ctx, projectID, checkout, true)
	if err != nil {
		return TraceResponse{}, err
	}
	return ComputeTrace(ctx, entry.store, from, to)
}

// ComputeTrace finds the shortest lane-ordered path over call, HTTP, route, IPC, and SQL edges.
func ComputeTrace(ctx context.Context, st *Store, fromQuery, toQuery string) (TraceResponse, error) {
	allNodes, err := st.ListNodes(ctx, "", "", "")
	if err != nil {
		return TraceResponse{}, err
	}
	allEdges, err := st.ListEdges(ctx, "", "", "")
	if err != nil {
		return TraceResponse{}, err
	}

	nodesByID := make(map[string]NodeRecord, len(allNodes))
	for _, n := range allNodes {
		nodesByID[n.ID] = n
	}

	fwd := map[string][]EdgeRecord{}
	rev := map[string][]EdgeRecord{}
	fileIPC := map[string][]EdgeRecord{} // filePath -> IPC edges originating in that file

	for _, e := range allEdges {
		switch e.Kind {
		case EdgeKindCall, EdgeKindHTTP, EdgeKindRoute, EdgeKindIPC, EdgeKindQuery, EdgeKindRead, EdgeKindWrite:
			fwd[e.FromID] = append(fwd[e.FromID], e)
			rev[e.ToID] = append(rev[e.ToID], e)
			if e.Kind == EdgeKindIPC {
				fp := strings.TrimPrefix(e.FromID, "file:")
				fileIPC[fp] = append(fileIPC[fp], e)
			}
		}
	}

	// Resolve start and optional end node IDs.
	fromID := resolveTraceNode(ctx, st, nodesByID, fromQuery)
	toID := resolveTraceNode(ctx, st, nodesByID, toQuery)

	if fromID == "" && toID == "" {
		// Pick the richest HTTP route that connects all the way to a SQL table.
		fromID = pickDefaultTraceStart(nodesByID, fwd, rev)
	}
	if fromID == "" && toID != "" {
		fromID = toID
		toID = ""
	}
	if fromID == "" {
		return TraceResponse{From: fromQuery, To: toQuery, Languages: []string{}, Hops: []TraceHop{}}, nil
	}

	var pathEdges []EdgeRecord
	var pathNodes []string

	if toID != "" && toID != fromID {
		pathNodes, pathEdges = bfsShortestPath(fromID, toID, nodesByID, fwd)
	} else {
		// Build a full end-to-end trace passing through fromID:
		// 1. Walk upstream (reverse) to a UI or HTTP entry point (when fromID is mid-stack or a table).
		upNodes, upEdges := bfsDeepestUpstream(fromID, nodesByID, rev)
		// 2. Walk downstream (forward) to the deepest SQL query/table.
		downNodes, downEdges := bfsDeepestDownstream(fromID, nodesByID, fwd)

		pathNodes = append(pathNodes, upNodes...)
		pathEdges = append(pathEdges, upEdges...)
		if len(downNodes) > 1 {
			pathNodes = append(pathNodes, downNodes[1:]...)
			pathEdges = append(pathEdges, downEdges...)
		}
		if len(pathNodes) == 0 {
			pathNodes = []string{fromID}
		}
	}

	hops := make([]TraceHop, 0, len(pathNodes)+2)
	langSet := map[string]bool{}
	fileSet := map[string]bool{}
	addedIPC := map[string]bool{}

	for i, nid := range pathNodes {
		n := nodesByID[nid]
		var inEdge *EdgeRecord
		if i > 0 && i-1 < len(pathEdges) {
			inEdge = &pathEdges[i-1]
		}
		lane := traceLaneForNode(n)
		edgeKind := EdgeKindCall
		prec := n.Precision
		if prec == "" {
			prec = PrecisionResolved
		}
		prov := provenanceForHop(n, inEdge)
		if inEdge != nil {
			edgeKind = inEdge.Kind
			if inEdge.Precision != "" {
				prec = inEdge.Precision
			}
		}
		label := formatHopLabel(n)
		shortLabel := formatShortHopLabel(n)
		hops = append(hops, TraceHop{
			Step:       len(hops) + 1,
			NodeID:     n.ID,
			Label:      label,
			ShortLabel: shortLabel,
			Lane:       lane,
			EdgeKind:   edgeKind,
			Provenance: prov,
			Precision:  prec,
			FilePath:   n.Path,
			Line:       n.LineStart,
		})
		if l := languageLabel(n); l != "" {
			langSet[l] = true
		}
		if n.Path != "" {
			fileSet[n.Path] = true
		}

		// Attach any Electron IPC side-channel invoked by the same file (e.g. app-only secret over IPC).
		if ipcList := fileIPC[n.Path]; len(ipcList) > 0 && lane == "renderer" {
			for _, ie := range ipcList {
				if addedIPC[ie.ToID] {
					continue
				}
				addedIPC[ie.ToID] = true
				ipcNode, ok := nodesByID[ie.ToID]
				if !ok {
					continue
				}
				hops = append(hops, TraceHop{
					Step:       len(hops) + 1,
					NodeID:     ipcNode.ID,
					Label:      ipcNode.Name,
					ShortLabel: shortIPCLabel(ipcNode.Name),
					Lane:       "desktop",
					EdgeKind:   EdgeKindIPC,
					Provenance: "IPC · Electron rule",
					Precision:  PrecisionResolved,
					FilePath:   ipcNode.Path,
					Line:       ipcNode.LineStart,
					Side:       true,
				})
				if ipcNode.Path != "" {
					fileSet[ipcNode.Path] = true
				}
				langSet["TypeScript"] = true
			}
		}
	}

	// Re-number steps cleanly.
	for i := range hops {
		hops[i].Step = i + 1
	}

	langs := sortedKeys(langSet)
	traceName := deriveTraceName(hops, fromQuery)
	copyText := formatTraceCopyText(traceName, hops)

	return TraceResponse{
		Name:      traceName,
		From:      pathNodes[0],
		To:        pathNodes[len(pathNodes)-1],
		Languages: langs,
		FileCount: len(fileSet),
		Hops:      hops,
		CopyText:  copyText,
	}, nil
}

func resolveTraceNode(ctx context.Context, st *Store, nodesByID map[string]NodeRecord, query string) string {
	q := strings.TrimSpace(query)
	if q == "" {
		return ""
	}
	if _, ok := nodesByID[q]; ok {
		return q
	}
	// Exact name match (case-insensitive), preferring symbols, routes, tables, queries over files.
	qLow := strings.ToLower(q)
	bestID := ""
	bestRank := 99
	for id, n := range nodesByID {
		if strings.ToLower(n.Name) == qLow || strings.ToLower(id) == qLow {
			rk := traceKindPriority(n.Kind)
			if rk < bestRank {
				bestRank = rk
				bestID = id
			}
		}
	}
	if bestID != "" {
		return bestID
	}
	// Substring / FTS search fallback.
	hits, err := st.Search(ctx, q, 10)
	if err == nil && len(hits) > 0 {
		sort.SliceStable(hits, func(i, j int) bool {
			return traceKindPriority(hits[i].Kind) < traceKindPriority(hits[j].Kind)
		})
		return hits[0].NodeID
	}
	return ""
}

func traceKindPriority(k NodeKind) int {
	switch k {
	case NodeKindSymbol:
		return 0
	case NodeKindRoute:
		return 1
	case NodeKindQuery:
		return 2
	case NodeKindTable:
		return 3
	case NodeKindIPC:
		return 4
	case NodeKindFile:
		return 5
	default:
		return 6
	}
}

func pickDefaultTraceStart(nodesByID map[string]NodeRecord, fwd, rev map[string][]EdgeRecord) string {
	// Prefer a renderer symbol with an HTTP path to a SQL table.
	var bestID string
	bestScore := -1
	for id, n := range nodesByID {
		if n.Kind != NodeKindRoute {
			continue
		}
		down, _ := bfsDeepestDownstream(id, nodesByID, fwd)
		up, _ := bfsDeepestUpstream(id, nodesByID, rev)
		score := len(down) + len(up)*2
		if len(down) > 0 && traceLaneForNode(nodesByID[down[len(down)-1]]) == "database" {
			score += 10
		}
		if score > bestScore {
			bestScore = score
			if len(up) > 0 {
				bestID = up[0]
			} else {
				bestID = id
			}
		}
	}
	return bestID
}

type bfsState struct {
	nodeID string
	nodes  []string
	edges  []EdgeRecord
	cost   int
}

func bfsShortestPath(fromID, toID string, nodesByID map[string]NodeRecord, fwd map[string][]EdgeRecord) ([]string, []EdgeRecord) {
	const maxDepth = 14
	queue := []bfsState{{nodeID: fromID, nodes: []string{fromID}}}
	bestCost := map[string]int{fromID: 0}

	var bestNodes []string
	var bestEdges []EdgeRecord
	foundCost := 1 << 30

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if cur.cost >= foundCost || len(cur.nodes) > maxDepth {
			continue
		}
		if cur.nodeID == toID {
			foundCost = cur.cost
			bestNodes = cur.nodes
			bestEdges = cur.edges
			continue
		}
		curLane := traceLaneOrder[traceLaneForNode(nodesByID[cur.nodeID])]
		for _, e := range fwd[cur.nodeID] {
			if e.Kind == EdgeKindIPC {
				continue
			}
			nextNode, ok := nodesByID[e.ToID]
			if !ok {
				continue
			}
			nextLane := traceLaneOrder[traceLaneForNode(nextNode)]
			// Enforce lane progression (allow same lane or forward lane; disallow stepping backwards).
			if nextLane < curLane {
				continue
			}
			stepCost := 1
			if e.Precision == PrecisionSyntactic {
				stepCost = 2
			}
			nc := cur.cost + stepCost
			if prev, seen := bestCost[e.ToID]; seen && prev <= nc {
				continue
			}
			bestCost[e.ToID] = nc
			nextNodes := append(append([]string(nil), cur.nodes...), e.ToID)
			nextEdges := append(append([]EdgeRecord(nil), cur.edges...), e)
			queue = append(queue, bfsState{nodeID: e.ToID, nodes: nextNodes, edges: nextEdges, cost: nc})
		}
	}
	if len(bestNodes) == 0 {
		return []string{fromID}, nil
	}
	return bestNodes, bestEdges
}

func bfsDeepestDownstream(fromID string, nodesByID map[string]NodeRecord, fwd map[string][]EdgeRecord) ([]string, []EdgeRecord) {
	const maxDepth = 10
	queue := []bfsState{{nodeID: fromID, nodes: []string{fromID}}}
	visited := map[string]int{fromID: 0}

	best := queue[0]
	bestScore := downstreamScore(nodesByID[fromID], 0)

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if len(cur.nodes) >= maxDepth {
			continue
		}
		curLane := traceLaneOrder[traceLaneForNode(nodesByID[cur.nodeID])]
		edges := fwd[cur.nodeID]
		// Sort deterministically: resolved before syntactic, SQL writes before reads.
		sortedEdges := append([]EdgeRecord(nil), edges...)
		sort.SliceStable(sortedEdges, func(i, j int) bool {
			if sortedEdges[i].Precision != sortedEdges[j].Precision {
				return sortedEdges[i].Precision == PrecisionResolved
			}
			if sortedEdges[i].Kind != sortedEdges[j].Kind {
				return sortedEdges[i].Kind == EdgeKindWrite
			}
			return sortedEdges[i].ToID < sortedEdges[j].ToID
		})
		for _, e := range sortedEdges {
			if e.Kind == EdgeKindIPC {
				continue
			}
			nextNode, ok := nodesByID[e.ToID]
			if !ok {
				continue
			}
			nextLane := traceLaneOrder[traceLaneForNode(nextNode)]
			if nextLane < curLane {
				continue
			}
			stepCost := 1
			if e.Precision == PrecisionSyntactic {
				stepCost = 2
			}
			nc := cur.cost + stepCost
			if prev, seen := visited[e.ToID]; seen && prev <= nc {
				continue
			}
			visited[e.ToID] = nc
			nextState := bfsState{
				nodeID: e.ToID,
				nodes:  append(append([]string(nil), cur.nodes...), e.ToID),
				edges:  append(append([]EdgeRecord(nil), cur.edges...), e),
				cost:   nc,
			}
			sc := downstreamScore(nextNode, len(nextState.nodes))
			if sc > bestScore || (sc == bestScore && nextState.cost < best.cost) {
				bestScore = sc
				best = nextState
			}
			queue = append(queue, nextState)
		}
	}
	return best.nodes, best.edges
}

func bfsDeepestUpstream(targetID string, nodesByID map[string]NodeRecord, rev map[string][]EdgeRecord) ([]string, []EdgeRecord) {
	const maxDepth = 8
	queue := []bfsState{{nodeID: targetID, nodes: []string{targetID}}}
	visited := map[string]int{targetID: 0}

	best := queue[0]
	bestLane := traceLaneOrder[traceLaneForNode(nodesByID[targetID])]

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if len(cur.nodes) >= maxDepth {
			continue
		}
		curLane := traceLaneOrder[traceLaneForNode(nodesByID[cur.nodeID])]
		for _, e := range rev[cur.nodeID] {
			if e.Kind == EdgeKindIPC {
				continue
			}
			prevNode, ok := nodesByID[e.FromID]
			if !ok {
				continue
			}
			prevLane := traceLaneOrder[traceLaneForNode(prevNode)]
			if prevLane > curLane {
				continue
			}
			stepCost := 1
			if e.Precision == PrecisionSyntactic {
				stepCost = 2
			}
			nc := cur.cost + stepCost
			if prev, seen := visited[e.FromID]; seen && prev <= nc {
				continue
			}
			visited[e.FromID] = nc
			nextState := bfsState{
				nodeID: e.FromID,
				nodes:  append(append([]string(nil), cur.nodes...), e.FromID),
				edges:  append(append([]EdgeRecord(nil), cur.edges...), e),
				cost:   nc,
			}
			if prevLane < bestLane || (prevLane == bestLane && len(nextState.nodes) > len(best.nodes)) {
				bestLane = prevLane
				best = nextState
			}
			queue = append(queue, nextState)
		}
	}

	// Reverse so order goes from upstream entry -> targetID.
	nLen := len(best.nodes)
	outNodes := make([]string, nLen)
	for i := 0; i < nLen; i++ {
		outNodes[i] = best.nodes[nLen-1-i]
	}
	eLen := len(best.edges)
	outEdges := make([]EdgeRecord, eLen)
	for i := 0; i < eLen; i++ {
		outEdges[i] = best.edges[eLen-1-i]
	}
	return outNodes, outEdges
}

func downstreamScore(n NodeRecord, hops int) int {
	lane := traceLaneOrder[traceLaneForNode(n)]
	score := lane * 100
	if n.Kind == NodeKindQuery {
		score += 40
		if strings.Contains(n.MetaJSON, `"isWrite":true`) {
			score += 25
		}
	} else if n.Kind == NodeKindTable {
		score += 20
	}
	return score - hops
}

func traceLaneForNode(n NodeRecord) string {
	switch n.Kind {
	case NodeKindTable, NodeKindQuery:
		return "database"
	case NodeKindRoute:
		return "entry"
	case NodeKindIPC:
		return "desktop"
	}
	switch NormalizeLayerID(n.Layer) {
	case "renderer":
		return "renderer"
	case "desktop":
		return "desktop"
	case "entry":
		return "entry"
	case "services":
		return "services"
	case "storage":
		return "storage"
	default:
		if strings.Contains(n.Path, "storage") || strings.Contains(n.Path, "store") {
			return "storage"
		}
		if strings.Contains(n.Path, "frontend/src/renderer") {
			return "renderer"
		}
		if strings.Contains(n.Path, "frontend/src/main") || strings.Contains(n.Path, "frontend/src/preload") {
			return "desktop"
		}
		return "services"
	}
}

func provenanceForHop(n NodeRecord, inEdge *EdgeRecord) string {
	if n.Kind == NodeKindIPC || (inEdge != nil && inEdge.Kind == EdgeKindIPC) {
		return "IPC · Electron rule"
	}
	if n.Kind == NodeKindRoute || (inEdge != nil && (inEdge.Kind == EdgeKindHTTP || inEdge.Kind == EdgeKindRoute)) {
		if inEdge != nil && inEdge.Kind == EdgeKindRoute {
			return "call · go/ast"
		}
		return "route · chi rule"
	}
	if n.Kind == NodeKindQuery || n.Kind == NodeKindTable || (inEdge != nil && (inEdge.Kind == EdgeKindQuery || inEdge.Kind == EdgeKindWrite || inEdge.Kind == EdgeKindRead)) {
		return "query · sqlc rule"
	}
	if n.Source == "go" {
		return "call · go/ast"
	}
	return "call · tree-sitter"
}

func formatHopLabel(n NodeRecord) string {
	if n.Kind == NodeKindQuery {
		var meta struct {
			Verb  string `json:"verb"`
			Table string `json:"table"`
		}
		if json.Unmarshal([]byte(n.MetaJSON), &meta) == nil && meta.Verb != "" && meta.Table != "" {
			return meta.Verb + " " + meta.Table
		}
	}
	return n.Name
}

func formatShortHopLabel(n NodeRecord) string {
	if n.Kind == NodeKindQuery {
		return formatHopLabel(n)
	}
	if n.Kind == NodeKindRoute {
		parts := strings.SplitN(n.Name, " ", 2)
		if len(parts) == 2 && len(parts[1]) > 18 {
			seg := path.Base(parts[1])
			return parts[0] + " …/" + seg
		}
		return n.Name
	}
	if idx := strings.LastIndex(n.Name, "."); idx >= 0 && strings.HasSuffix(n.Name[:idx], "Controller") {
		return n.Name[idx+1:] + " handler"
	}
	return n.Name
}

func shortIPCLabel(ch string) string {
	if strings.Contains(strings.ToLower(ch), "approval") {
		return "App-only secret"
	}
	return ch
}

func languageLabel(n NodeRecord) string {
	switch n.Source {
	case "go", "chi":
		return "Go"
	case "typescript", "tsx", "javascript", "electron-ipc":
		return "TypeScript"
	case "sql", "sqlc", "sql-migration":
		return "SQL"
	case "swift":
		return "Swift"
	case "kotlin":
		return "Kotlin"
	default:
		return ""
	}
}

func deriveTraceName(hops []TraceHop, fallback string) string {
	for _, h := range hops {
		if h.ShortLabel != "" {
			return h.ShortLabel
		}
	}
	if fallback != "" {
		return fallback
	}
	return "Request trace"
}

func formatTraceCopyText(name string, hops []TraceHop) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Trace: %s (%d hops)\n", name, len(hops))
	for _, h := range hops {
		fmt.Fprintf(&b, "%d. %s:%d — %s (%s)\n", h.Step, h.FilePath, h.Line, h.Label, h.Provenance)
	}
	return b.String()
}
