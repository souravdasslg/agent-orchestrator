//go:build !darwin

package keychain

type unsupportedBackend struct{}

func defaultBackend() Backend { return unsupportedBackend{} }

func (unsupportedBackend) Available() bool                    { return false }
func (unsupportedBackend) Get(string, string) (string, error) { return "", ErrUnavailable }
func (unsupportedBackend) Set(string, string, string) error   { return ErrUnavailable }
func (unsupportedBackend) Delete(string, string) error        { return ErrUnavailable }
