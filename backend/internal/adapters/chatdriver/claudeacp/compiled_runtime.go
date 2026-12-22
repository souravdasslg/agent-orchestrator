// Fork addition (AOT runtime): locates the compiled claude-agent-acp binary and
// the packaged Node runtime inside an ACP runtime directory.
package claudeacp

import (
	"path/filepath"
	"runtime"
)

func compiledACPRuntime(runtimeDir string) (string, bool) {
	name := "claude-agent-acp"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(runtimeDir, name)
	return path, requireFile(path, "compiled claude-agent-acp runtime") == nil
}

func packagedNodePath(runtimeDir string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(runtimeDir, "node", "node.exe")
	}
	return filepath.Join(runtimeDir, "node", "bin", "node")
}
