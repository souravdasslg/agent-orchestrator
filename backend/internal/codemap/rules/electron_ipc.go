// Fork addition (Map): Electron IPC rule matching ipcMain.handle/on against ipcRenderer.invoke/send
// and contextBridge.exposeInMainWorld bindings.
package rules

import (
	"regexp"
	"sort"
	"strings"
)

// IPCChannel describes a matched Electron IPC channel across main, preload, and renderer.
type IPCChannel struct {
	Channel        string `json:"channel"`
	ConstName      string `json:"constName,omitempty"`
	BridgeName     string `json:"bridgeName,omitempty"`
	MainFile       string `json:"mainFile"`
	MainLine       int    `json:"mainLine"`
	PreloadFile    string `json:"preloadFile,omitempty"`
	PreloadLine    int    `json:"preloadLine,omitempty"`
	RendererFile   string `json:"rendererFile,omitempty"`
	RendererLine   int    `json:"rendererLine,omitempty"`
	RendererSymbol string `json:"rendererSymbol,omitempty"`
}

var (
	constChannelRe   = regexp.MustCompile(`(?:export\s+)?const\s+([A-Z][A-Z0-9_]*CHANNEL[A-Z0-9_]*)\s*=\s*["']([^"']+)["']`)
	ipcMainHandleRe  = regexp.MustCompile(`ipcMain\.(?:handle|on)\s*\(\s*(?:["']([^"']+)["']|([A-Z][A-Z0-9_]+))`)
	ipcRendererInvRe = regexp.MustCompile(`(?:ipcRenderer|guard)\.(?:invoke|send)\s*\(\s*(?:["']([^"']+)["']|([A-Z][A-Z0-9_]+))`)
	contextBridgeRe  = regexp.MustCompile(`contextBridge\.exposeInMainWorld\s*\(\s*["']([^"']+)["']`)
)

// ExtractElectronIPC extracts IPC channels from TS/JS source files across main, preload, shared, and renderer.
func ExtractElectronIPC(tsSources map[string][]byte) []IPCChannel {
	paths := make([]string, 0, len(tsSources))
	for p := range tsSources {
		paths = append(paths, p)
	}
	sort.Strings(paths)

	// Pass 1: collect shared channel constant definitions (e.g. CREW_APPROVAL_SECRET_CHANNEL = "crew:approvalSecret").
	constMap := map[string]string{}
	for _, p := range paths {
		for _, m := range constChannelRe.FindAllStringSubmatch(string(tsSources[p]), -1) {
			if len(m) >= 3 {
				constMap[m[1]] = m[2]
			}
		}
	}

	channels := map[string]*IPCChannel{}
	ensureChan := func(ch, constName string) *IPCChannel {
		entry, ok := channels[ch]
		if !ok {
			entry = &IPCChannel{Channel: ch, ConstName: constName}
			channels[ch] = entry
		} else if entry.ConstName == "" && constName != "" {
			entry.ConstName = constName
		}
		return entry
	}

	// Pass 2: match ipcMain.handle/on and ipcRenderer/guard.invoke/send + contextBridge names.
	for _, p := range paths {
		src := string(tsSources[p])
		lines := strings.Split(src, "\n")
		bridgeName := ""
		if bm := contextBridgeRe.FindStringSubmatch(src); bm != nil {
			bridgeName = bm[1]
		}

		for idx, line := range lines {
			lineNum := idx + 1
			if m := ipcMainHandleRe.FindStringSubmatch(line); m != nil {
				ch, cname := resolveChannelMatch(m[1], m[2], constMap)
				if ch != "" {
					entry := ensureChan(ch, cname)
					if entry.MainFile == "" {
						entry.MainFile = p
						entry.MainLine = lineNum
					}
				}
			}
			if m := ipcRendererInvRe.FindStringSubmatch(line); m != nil {
				ch, cname := resolveChannelMatch(m[1], m[2], constMap)
				if ch != "" {
					entry := ensureChan(ch, cname)
					if strings.Contains(p, "preload") {
						if entry.PreloadFile == "" {
							entry.PreloadFile = p
							entry.PreloadLine = lineNum
						}
						if bridgeName != "" && entry.BridgeName == "" {
							entry.BridgeName = bridgeName
						}
					} else if entry.RendererFile == "" {
						entry.RendererFile = p
						entry.RendererLine = lineNum
					}
				}
			}
		}
	}

	// Pass 3: if a bridge name is known (e.g. aoCrewApproval), find renderer callers referencing window.<bridgeName>.
	// Match on an exact identifier boundary (so ".ao" never matches ".aoCrewApproval"), and only
	// whole-bridge match dedicated small bridges (<= 5 channels) so broad namespaces like window.ao
	// do not attach every IPC channel to unrelated renderer files.
	bridgeToChans := map[string][]*IPCChannel{}
	for _, entry := range channels {
		if entry.BridgeName != "" {
			bridgeToChans[entry.BridgeName] = append(bridgeToChans[entry.BridgeName], entry)
		}
	}
	if len(bridgeToChans) > 0 {
		for _, p := range paths {
			if !strings.Contains(p, "/renderer/") {
				continue
			}
			lines := strings.Split(string(tsSources[p]), "\n")
			for bridge, list := range bridgeToChans {
				if len(list) > 5 {
					continue
				}
				needle := "." + bridge
				for idx, line := range lines {
					if hasIdentPropAccess(line, needle) {
						for _, entry := range list {
							if entry.RendererFile == "" {
								entry.RendererFile = p
								entry.RendererLine = idx + 1
							}
						}
					}
				}
			}
		}
	}

	out := make([]IPCChannel, 0, len(channels))
	for _, c := range channels {
		if c.MainFile != "" {
			out = append(out, *c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Channel < out[j].Channel })
	return out
}

func resolveChannelMatch(lit, ident string, constMap map[string]string) (string, string) {
	if lit != "" {
		return lit, ""
	}
	if ident != "" {
		if v, ok := constMap[ident]; ok {
			return v, ident
		}
		return ident, ident
	}
	return "", ""
}

func hasIdentPropAccess(line, needle string) bool {
	start := 0
	for {
		idx := strings.Index(line[start:], needle)
		if idx < 0 {
			return false
		}
		after := start + idx + len(needle)
		if after >= len(line) {
			return true
		}
		ch := line[after]
		isIdent := (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '$'
		if !isIdent {
			return true
		}
		start = after
	}
}
