package browsercdp

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	aoprocess "github.com/aoagents/agent-orchestrator/backend/internal/process"
)

const (
	defaultLaunchTimeout = 15 * time.Second
	defaultIdleTimeout   = 30 * time.Minute
)

var devtoolsListeningRe = regexp.MustCompile(`DevTools listening on (ws://127\.0\.0\.1:\d+/devtools/browser/[^\s]+)`)

// ProcessConfig configures the on-demand isolated Chromium process.
type ProcessConfig struct {
	DataDir       string
	ProfileName   string
	BinaryPath    string
	Headed        bool
	IdleTimeout   time.Duration
	LaunchTimeout time.Duration
	Log           *slog.Logger
}

// Instance represents one running isolated Chromium process and its CDP client.
type Instance struct {
	cmd        *exec.Cmd
	wsURL      string
	client     *Client
	profileDir string
	exited     chan struct{}
}

// Client returns the active CDP client for this instance.
func (i *Instance) Client() *Client { return i.client }

// WSURL returns the browser-level DevTools WebSocket URL.
func (i *Instance) WSURL() string { return i.wsURL }

// ProfileDir returns the isolated --user-data-dir path used by this instance.
func (i *Instance) ProfileDir() string { return i.profileDir }

// Alive reports whether both the Chrome process and CDP WebSocket are running.
func (i *Instance) Alive() bool {
	select {
	case <-i.exited:
		return false
	case <-i.client.Done():
		return false
	default:
		return true
	}
}

// Close gracefully terminates the Chromium process and closes the CDP client.
func (i *Instance) Close() error {
	if i == nil {
		return nil
	}
	if i.client != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = i.client.Call(ctx, "", "Browser.close", nil, nil)
		cancel()
		_ = i.client.Close()
	}
	if i.cmd == nil {
		if i.exited != nil {
			select {
			case <-i.exited:
			default:
				close(i.exited)
			}
		}
		return nil
	}
	select {
	case <-i.exited:
		return nil
	case <-time.After(3 * time.Second):
	}
	if i.cmd != nil && i.cmd.Process != nil {
		_ = i.cmd.Process.Kill()
	}
	select {
	case <-i.exited:
	case <-time.After(2 * time.Second):
	}
	return nil
}

// LaunchInstance starts an isolated Chrome process under DataDir/browser-profiles/<ProfileName>.
func LaunchInstance(ctx context.Context, cfg ProcessConfig) (*Instance, error) {
	if strings.TrimSpace(cfg.DataDir) == "" {
		return nil, errors.New("browsercdp: DataDir is required")
	}
	binaryPath, err := DiscoverBinary(DiscoverOptions{ExplicitPath: cfg.BinaryPath})
	if err != nil {
		return nil, err
	}
	profileName := sanitizeProfileSegment(cfg.ProfileName)
	if profileName == "" {
		profileName = "default"
	}
	profileDir := filepath.Join(cfg.DataDir, "browser-profiles", profileName)
	if err := os.MkdirAll(profileDir, 0o700); err != nil {
		return nil, fmt.Errorf("create browser profile dir: %w", err)
	}

	args := buildChromeArgs(profileDir, cfg.Headed)
	cmd := aoprocess.Command(binaryPath, args...)
	cmd.Stdin = nil
	cmd.Stdout = io.Discard
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("chrome stderr pipe: %w", err)
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start chrome %s: %w", binaryPath, err)
	}

	launchTimeout := cfg.LaunchTimeout
	if launchTimeout <= 0 {
		launchTimeout = defaultLaunchTimeout
	}
	exited := make(chan struct{})
	wsCh := make(chan string, 1)
	errCh := make(chan error, 1)
	go func() {
		// Wait closes the pipe, so it must follow the last read.
		output := scanDevToolsURL(stderr, wsCh)
		waitErr := cmd.Wait()
		if waitErr == nil {
			waitErr = errors.New("exit status 0")
		}
		errCh <- fmt.Errorf("%w: %s", waitErr, output)
		close(exited)
	}()

	var wsURL string
	timer := time.NewTimer(launchTimeout)
	defer timer.Stop()
	select {
	case wsURL = <-wsCh:
	case scanErr := <-errCh:
		killCmd(cmd, exited)
		return nil, fmt.Errorf("chrome exited before DevTools listened: %w", scanErr)
	case <-timer.C:
		killCmd(cmd, exited)
		return nil, fmt.Errorf("timed out waiting %s for chrome DevTools endpoint", launchTimeout)
	case <-ctx.Done():
		killCmd(cmd, exited)
		return nil, ctx.Err()
	}

	dialCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	client, err := DialCDP(dialCtx, wsURL)
	cancel()
	if err != nil {
		killCmd(cmd, exited)
		return nil, err
	}

	return &Instance{
		cmd:        cmd,
		wsURL:      wsURL,
		client:     client,
		profileDir: profileDir,
		exited:     exited,
	}, nil
}

func buildChromeArgs(profileDir string, headed bool) []string {
	args := []string{
		"--user-data-dir=" + profileDir,
		"--remote-debugging-port=0",
		"--remote-debugging-address=127.0.0.1",
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-background-networking",
		"--disable-sync",
		"--disable-default-apps",
		"--disable-component-extensions-with-background-pages",
		"--disable-features=Translate,MediaRouter",
		"--password-store=basic",
		"--use-mock-keychain",
		"--window-size=1280,720",
	}
	if !headed {
		args = append(args, "--headless=new")
	}
	args = append(args, "about:blank")
	return args
}

// scanDevToolsURL reads Chrome's output to the end, reports the DevTools address
// once, and returns the last lines for an error message.
func scanDevToolsURL(r io.Reader, wsCh chan<- string) string {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 16*1024), 256*1024)
	var lastLines []string
	found := false
	for scanner.Scan() {
		line := scanner.Text()
		if !found {
			if m := devtoolsListeningRe.FindStringSubmatch(line); len(m) == 2 {
				found = true
				wsCh <- m[1]
			} else {
				lastLines = append(lastLines, line)
				if len(lastLines) > 8 {
					lastLines = lastLines[len(lastLines)-8:]
				}
			}
		}
	}
	// A line too long to scan must not stop the draining: a full pipe blocks Chrome.
	_, _ = io.Copy(io.Discard, r)
	return strings.Join(lastLines, " | ")
}

func killCmd(cmd *exec.Cmd, exited <-chan struct{}) {
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
	select {
	case <-exited:
	case <-time.After(2 * time.Second):
	}
}

func sanitizeProfileSegment(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			b.WriteRune(r)
		}
	}
	return b.String()
}

// Manager lazily starts one isolated Chrome instance on demand and reaps it after IdleTimeout.
type Manager struct {
	cfg ProcessConfig
	log *slog.Logger

	// launchMu is held while Chrome starts or stops: a second Chrome on the same
	// profile hands over to the first and exits. It is taken before mu.
	launchMu sync.Mutex

	mu         sync.Mutex
	instance   *Instance
	activeRefs int
	closed     bool
	idleTimer  *time.Timer
	launchFn   func(ctx context.Context, cfg ProcessConfig) (*Instance, error)
}

// NewManager creates an idle-reaping Chrome process manager.
func NewManager(cfg ProcessConfig) *Manager {
	if cfg.IdleTimeout <= 0 {
		cfg.IdleTimeout = defaultIdleTimeout
	}
	log := cfg.Log
	if log == nil {
		log = slog.Default()
	}
	return &Manager{
		cfg:      cfg,
		log:      log,
		launchFn: LaunchInstance,
	}
}

// Acquire ensures Chrome is running, increments the active lease count, and returns a release hook.
func (m *Manager) Acquire(ctx context.Context) (*Instance, func(), error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, nil, errors.New("browsercdp manager closed")
	}
	if m.idleTimer != nil {
		m.idleTimer.Stop()
		m.idleTimer = nil
	}
	if inst := m.leaseRunningLocked(); inst != nil {
		m.mu.Unlock()
		return inst, m.releaseOnce(), nil
	}
	m.mu.Unlock()

	m.launchMu.Lock()
	defer m.launchMu.Unlock()
	m.mu.Lock()
	if inst := m.leaseRunningLocked(); inst != nil {
		m.mu.Unlock()
		return inst, m.releaseOnce(), nil
	}
	old := m.instance
	m.instance = nil
	m.mu.Unlock()
	if old != nil {
		_ = old.Close()
	}

	inst, err := m.launchFn(ctx, m.cfg)
	if err != nil {
		return nil, nil, err
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		_ = inst.Close()
		return nil, nil, errors.New("browsercdp manager closed")
	}
	m.instance = inst
	m.activeRefs++
	m.mu.Unlock()
	return inst, m.releaseOnce(), nil
}

func (m *Manager) leaseRunningLocked() *Instance {
	if m.instance == nil || !m.instance.Alive() {
		return nil
	}
	m.activeRefs++
	return m.instance
}

// Running reports whether a managed isolated Chrome instance is currently alive.
func (m *Manager) Running() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.instance != nil && m.instance.Alive()
}

// Close shuts down any running Chrome instance and prevents future launches.
func (m *Manager) Close() error {
	m.mu.Lock()
	m.closed = true
	if m.idleTimer != nil {
		m.idleTimer.Stop()
		m.idleTimer = nil
	}
	inst := m.instance
	m.instance = nil
	m.mu.Unlock()
	if inst != nil {
		return inst.Close()
	}
	return nil
}

func (m *Manager) releaseOnce() func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			m.mu.Lock()
			if m.activeRefs > 0 {
				m.activeRefs--
			}
			if m.activeRefs == 0 && !m.closed && m.instance != nil {
				timeout := m.cfg.IdleTimeout
				m.idleTimer = time.AfterFunc(timeout, m.reapIfIdle)
			}
			m.mu.Unlock()
		})
	}
}

func (m *Manager) reapIfIdle() {
	m.launchMu.Lock()
	defer m.launchMu.Unlock()
	m.mu.Lock()
	if m.activeRefs > 0 || m.instance == nil {
		m.mu.Unlock()
		return
	}
	inst := m.instance
	m.instance = nil
	m.idleTimer = nil
	m.mu.Unlock()
	m.log.Info("browsercdp: reaping idle isolated chrome instance")
	_ = inst.Close()
}
