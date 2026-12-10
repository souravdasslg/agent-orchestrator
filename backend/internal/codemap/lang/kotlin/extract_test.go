package kotlin

import (
	"os"
	"path/filepath"
	"testing"
)

func TestKotlinFixtureExtraction(t *testing.T) {
	fixtureRoot := filepath.Join("..", "..", "testdata", "kotlin")
	files := []string{
		"src/main/kotlin/com/lantern/core/Beacon.kt",
		"src/main/kotlin/com/lantern/service/BeaconRunner.kt",
	}
	resolver := NewResolver(files)

	coreSrc, err := os.ReadFile(filepath.Join(fixtureRoot, filepath.FromSlash(files[0])))
	if err != nil {
		t.Fatalf("read Beacon.kt: %v", err)
	}
	coreFile, err := ExtractFile(files[0], coreSrc, resolver)
	if err != nil {
		t.Fatalf("ExtractFile core: %v", err)
	}
	resolver.RegisterExtractedFile(coreFile)

	svcSrc, err := os.ReadFile(filepath.Join(fixtureRoot, filepath.FromSlash(files[1])))
	if err != nil {
		t.Fatalf("read BeaconRunner.kt: %v", err)
	}
	svcFile, err := ExtractFile(files[1], svcSrc, resolver)
	if err != nil {
		t.Fatalf("ExtractFile svc: %v", err)
	}

	if svcFile.Package != "com.lantern.service" {
		t.Fatalf("Package = %q, want com.lantern.service", svcFile.Package)
	}
	var sawBeaconImport, sawFuncImport, sawExtImport bool
	for _, imp := range svcFile.Imports {
		switch imp.RawPath {
		case "com.lantern.core.Beacon":
			if !imp.External && imp.Resolved == files[0] {
				sawBeaconImport = true
			}
		case "com.lantern.core.makeBeacon":
			if !imp.External && imp.Resolved == files[0] {
				sawFuncImport = true
			}
		case "java.time.Instant":
			if imp.External {
				sawExtImport = true
			}
		}
	}
	if !sawBeaconImport || !sawFuncImport || !sawExtImport {
		t.Fatalf("Kotlin imports mismatch: beacon=%v func=%v ext=%v imports=%+v", sawBeaconImport, sawFuncImport, sawExtImport, svcFile.Imports)
	}

	var sawRunner, sawLaunch bool
	for _, s := range svcFile.Symbols {
		if s.Name == "BeaconRunner" {
			sawRunner = true
		}
		if s.Name == "BeaconRunner.launch" {
			sawLaunch = true
		}
	}
	if !sawRunner || !sawLaunch {
		t.Fatalf("Kotlin symbols mismatch: runner=%v launch=%v symbols=%+v", sawRunner, sawLaunch, svcFile.Symbols)
	}
}
