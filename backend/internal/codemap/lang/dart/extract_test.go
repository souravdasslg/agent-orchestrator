package dart

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDartFixtureExtraction(t *testing.T) {
	fixtureRoot := filepath.Join("..", "..", "testdata", "dart")
	files := []string{
		"lib/models/book_item.dart",
		"lib/services/shelf_service.dart",
	}
	resolver := NewResolver(fixtureRoot, files)

	src, err := os.ReadFile(filepath.Join(fixtureRoot, "lib/services/shelf_service.dart"))
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	got, err := ExtractFile("lib/services/shelf_service.dart", src, resolver)
	if err != nil {
		t.Fatalf("ExtractFile: %v", err)
	}

	var sawPkgImport, sawRelImport, sawExtImport bool
	for _, imp := range got.Imports {
		switch imp.RawPath {
		case "package:lantern_reader/models/book_item.dart":
			if !imp.External && imp.Resolved == "lib/models/book_item.dart" {
				sawPkgImport = true
			}
		case "../models/book_item.dart":
			if !imp.External && imp.Resolved == "lib/models/book_item.dart" {
				sawRelImport = true
			}
		case "package:http/http.dart":
			if imp.External {
				sawExtImport = true
			}
		}
	}
	if !sawPkgImport || !sawRelImport || !sawExtImport {
		t.Fatalf("imports mismatch: pkg=%v rel=%v ext=%v imports=%+v", sawPkgImport, sawRelImport, sawExtImport, got.Imports)
	}

	var sawClass, sawMethod, sawFunc bool
	for _, s := range got.Symbols {
		switch s.Name {
		case "ShelfService":
			sawClass = true
		case "ShelfService.describeBook":
			sawMethod = true
		case "formatTop":
			sawFunc = true
		}
	}
	if !sawClass || !sawMethod || !sawFunc {
		t.Fatalf("symbols mismatch: class=%v method=%v func=%v symbols=%+v", sawClass, sawMethod, sawFunc, got.Symbols)
	}
	if len(got.Calls) == 0 {
		t.Fatalf("expected at least one call extracted from fixture")
	}
}
