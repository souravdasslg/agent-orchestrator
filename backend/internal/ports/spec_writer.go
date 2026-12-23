// Fork addition (Specs): a session that writes specs reads a checkout but never needs it built.
package ports

// SkipsSetup reports whether the session starts without the project's setup commands.
func (c SpawnConfig) SkipsSetup() bool {
	return c.JoinSession != "" || c.SpecRunID != ""
}
