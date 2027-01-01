//go:build darwin

package keychain

import (
	"bytes"
	"errors"
	"os/exec"
	"strings"

	aoprocess "github.com/aoagents/agent-orchestrator/backend/internal/process"
)

type darwinKeychain struct{}

func defaultBackend() Backend { return darwinKeychain{} }

func (darwinKeychain) Available() bool {
	_, err := exec.LookPath("/usr/bin/security")
	return err == nil
}

func (darwinKeychain) Get(service, account string) (string, error) {
	cmd := aoprocess.Command("/usr/bin/security", "find-generic-password", "-s", service, "-a", account, "-w")
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if strings.Contains(stderr.String(), "could not be found") {
			return "", ErrNotFound
		}
		return "", errors.New(strings.TrimSpace(stderr.String()))
	}
	return strings.TrimRight(stdout.String(), "\r\n"), nil
}

func (darwinKeychain) Set(service, account, secret string) error {
	cmd := aoprocess.Command("/usr/bin/security", "add-generic-password", "-U", "-s", service, "-a", account, "-w", secret)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return errors.New(strings.TrimSpace(stderr.String()))
	}
	return nil
}

func (darwinKeychain) Delete(service, account string) error {
	cmd := aoprocess.Command("/usr/bin/security", "delete-generic-password", "-s", service, "-a", account)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if strings.Contains(stderr.String(), "could not be found") {
			return nil
		}
		return errors.New(strings.TrimSpace(stderr.String()))
	}
	return nil
}
