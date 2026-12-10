// Fork addition (Map): language grammar registry for codemap extractors.
package registry

import (
	"sync"

	"github.com/odvcencio/gotreesitter"
)

type grammarEntry struct {
	blobFile string
	loader   func() *gotreesitter.Language
}

var (
	mu       sync.RWMutex
	grammars = map[string]grammarEntry{}
)

// RegisterGrammar registers one allowed gotreesitter grammar package.
func RegisterGrammar(name, blobFile string, loader func() *gotreesitter.Language) {
	mu.Lock()
	defer mu.Unlock()
	grammars[name] = grammarEntry{blobFile: blobFile, loader: loader}
}

// Language returns the gotreesitter language for name, or nil if unregistered.
func Language(name string) *gotreesitter.Language {
	mu.RLock()
	entry, ok := grammars[name]
	mu.RUnlock()
	if !ok || entry.loader == nil {
		return nil
	}
	return entry.loader()
}

// RegisteredGrammars returns a copy of registered grammar names mapped to their .bin file names.
func RegisteredGrammars() map[string]string {
	mu.RLock()
	defer mu.RUnlock()
	out := make(map[string]string, len(grammars))
	for k, v := range grammars {
		out[k] = v.blobFile
	}
	return out
}
