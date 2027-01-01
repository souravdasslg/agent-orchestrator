package browsercdp

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// ErrBrowserNotFound indicates no supported Chromium-based browser binary was found.
var ErrBrowserNotFound = errors.New("no supported Chrome or Chromium binary found; install Google Chrome or set AO_CHROME_BINARY")

// DiscoverOptions overrides defaults when locating a Chromium binary.
type DiscoverOptions struct {
	ExplicitPath string
	GOOS         string
	HomeDir      string
	LookPath     func(file string) (string, error)
	Stat         func(name string) (os.FileInfo, error)
}

// DiscoverBinary locates a Chromium-based browser executable on the host.
func DiscoverBinary(opts DiscoverOptions) (string, error) {
	statFn := opts.Stat
	if statFn == nil {
		statFn = os.Stat
	}
	lookPathFn := opts.LookPath
	if lookPathFn == nil {
		lookPathFn = exec.LookPath
	}
	goos := opts.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	home := opts.HomeDir
	if home == "" {
		home, _ = os.UserHomeDir()
	}

	explicit := strings.TrimSpace(opts.ExplicitPath)
	if explicit == "" {
		explicit = strings.TrimSpace(os.Getenv("AO_CHROME_BINARY"))
	}
	if explicit != "" {
		if isExecutableFile(explicit, statFn, goos) {
			return explicit, nil
		}
		return "", errors.New("AO_CHROME_BINARY does not point to an executable browser binary: " + explicit)
	}

	for _, candidate := range candidatePaths(goos, home) {
		if isExecutableFile(candidate, statFn, goos) {
			return candidate, nil
		}
	}
	for _, name := range candidateNames(goos) {
		if found, err := lookPathFn(name); err == nil && isExecutableFile(found, statFn, goos) {
			return found, nil
		}
	}
	return "", ErrBrowserNotFound
}

func isExecutableFile(path string, statFn func(string) (os.FileInfo, error), goos string) bool {
	if path == "" {
		return false
	}
	info, err := statFn(path)
	if err != nil || info.IsDir() {
		return false
	}
	if goos == "windows" {
		return true
	}
	return info.Mode()&0o111 != 0
}

func candidatePaths(goos, home string) []string {
	switch goos {
	case "darwin":
		paths := []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta",
			"/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
		}
		if home != "" {
			paths = append(paths,
				filepath.Join(home, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
				filepath.Join(home, "Applications", "Chromium.app", "Contents", "MacOS", "Chromium"),
				filepath.Join(home, "Applications", "Brave Browser.app", "Contents", "MacOS", "Brave Browser"),
				filepath.Join(home, "Applications", "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"),
			)
		}
		return paths
	case "windows":
		var roots []string
		for _, env := range []string{"PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"} {
			if v := strings.TrimSpace(os.Getenv(env)); v != "" {
				roots = append(roots, v)
			}
		}
		relatives := []string{
			filepath.Join("Google", "Chrome", "Application", "chrome.exe"),
			filepath.Join("Google", "Chrome Beta", "Application", "chrome.exe"),
			filepath.Join("Chromium", "Application", "chrome.exe"),
			filepath.Join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
			filepath.Join("Microsoft", "Edge", "Application", "msedge.exe"),
		}
		paths := make([]string, 0, len(roots)*len(relatives))
		for _, root := range roots {
			for _, rel := range relatives {
				paths = append(paths, filepath.Join(root, rel))
			}
		}
		return paths
	default:
		return []string{
			"/usr/bin/google-chrome",
			"/usr/bin/google-chrome-stable",
			"/usr/bin/chromium",
			"/usr/bin/chromium-browser",
			"/snap/bin/chromium",
			"/usr/bin/brave-browser",
			"/usr/bin/microsoft-edge",
		}
	}
}

func candidateNames(goos string) []string {
	switch goos {
	case "darwin":
		return []string{"google-chrome", "chromium"}
	case "windows":
		return []string{"chrome.exe", "chromium.exe", "msedge.exe", "brave.exe"}
	default:
		return []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge"}
	}
}
