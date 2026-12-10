package swift

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap/lang/registry"
)

func TestSwiftFixtureExtractionAndIntraModuleEdges(t *testing.T) {
	fixtureRoot := filepath.Join("..", "..", "testdata", "swift")
	resolver := NewResolver(fixtureRoot)

	paths := []string{
		"Sources/LanternCore/LampState.swift",
		"Sources/LanternCore/LampController.swift",
		"Sources/LanternUI/LampScreen.swift",
	}
	var extracted []registry.ExtractedFile
	for _, rel := range paths {
		src, err := os.ReadFile(filepath.Join(fixtureRoot, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatalf("read %s: %v", rel, err)
		}
		f, err := ExtractFile(rel, src, resolver)
		if err != nil {
			t.Fatalf("ExtractFile(%s): %v", rel, err)
		}
		extracted = append(extracted, f)
	}

	// Verify Package.swift module assignment and cross-target import resolution
	uiFile := extracted[2]
	if uiFile.Module != "LanternUI" {
		t.Fatalf("expected module LanternUI, got %q", uiFile.Module)
	}
	var sawLocalTarget, sawFoundation bool
	for _, imp := range uiFile.Imports {
		if imp.RawPath == "LanternCore" && !imp.External && imp.Resolved == "Sources/LanternCore" {
			sawLocalTarget = true
		}
		if imp.RawPath == "Foundation" && imp.External {
			sawFoundation = true
		}
	}
	if !sawLocalTarget || !sawFoundation {
		t.Fatalf("Swift imports mismatch: local=%v foundation=%v imports=%+v", sawLocalTarget, sawFoundation, uiFile.Imports)
	}

	// Verify intra-module syntactic edge between LampController.swift -> LampState.swift
	intra := ResolveIntraModuleEdges(extracted)
	var sawIntra bool
	for _, e := range intra {
		if e.FromFile == "Sources/LanternCore/LampController.swift" && e.ToFile == "Sources/LanternCore/LampState.swift" {
			sawIntra = true
		}
	}
	if !sawIntra {
		t.Fatalf("expected syntactic intra-module edge LampController -> LampState, got %+v", intra)
	}
}
