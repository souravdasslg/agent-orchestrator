package opencode

// HideSystemInstallsForTest limits binary lookup to PATH and HOME until the returned func runs.
func HideSystemInstallsForTest() (restore func()) {
	paths, prefixes := opencodeUnixPaths, homebrewDefaultPrefixes
	opencodeUnixPaths, homebrewDefaultPrefixes = nil, nil
	return func() { opencodeUnixPaths, homebrewDefaultPrefixes = paths, prefixes }
}
