package codemap_test

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"syscall"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/codemap"
)

func procCPUTime() time.Duration {
	var ru syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &ru); err != nil {
		return 0
	}
	u := time.Duration(ru.Utime.Sec)*time.Second + time.Duration(ru.Utime.Usec)*time.Microsecond
	s := time.Duration(ru.Stime.Sec)*time.Second + time.Duration(ru.Stime.Usec)*time.Microsecond
	return u + s
}

func sqliteTotalBytes(dataDir string) int64 {
	var total int64
	_ = filepath.Walk(dataDir, func(_ string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			total += info.Size()
		}
		return nil
	})
	return total
}

// TestSoakAO runs a live file-watching soak test against a temporary clone of AO
// when AO_CODEMAP_SOAK_REPO is set (duration controlled by AO_CODEMAP_SOAK_SECONDS, default 1800).
func TestSoakAO(t *testing.T) {
	repoPath := os.Getenv("AO_CODEMAP_SOAK_REPO")
	if repoPath == "" {
		t.Skip("set AO_CODEMAP_SOAK_REPO=<temp clone path> to run live soak test")
	}
	soakSec := 1800
	if raw := os.Getenv("AO_CODEMAP_SOAK_SECONDS"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			soakSec = v
		}
	}
	idleSec := 30
	if soakSec < 60 {
		idleSec = 5
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	dataDir := t.TempDir()
	svc := codemap.NewService(dataDir, staticResolver{checkout: repoPath})
	defer svc.Close()

	// Subscribe before initial build so we observe live watcher ready events.
	evCh, unsub := svc.Subscribe("ao")
	defer unsub()

	t0 := time.Now()
	ov, err := svc.Rebuild(ctx, "ao", "")
	if err != nil {
		t.Fatalf("initial Rebuild failed: %v", err)
	}
	// Start watcher by calling Overview once.
	if _, err := svc.Overview(ctx, "ao", ""); err != nil {
		t.Fatalf("Overview failed: %v", err)
	}
	runtime.GC()
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	startHeapMB := float64(ms.HeapAlloc) / (1024 * 1024)
	startDBBytes := sqliteTotalBytes(dataDir)
	t.Logf("SOAK_INIT: build=%s goPackages=%d tsFiles=%d heapMB=%.1f dbMB=%.2f goroutines=%d",
		time.Since(t0).Round(time.Millisecond), ov.GoPackages, ov.TSFiles,
		startHeapMB, float64(startDBBytes)/(1024*1024), runtime.NumGoroutine(),
	)

	// Measure idle CPU while repo is completely still.
	drainEvents(evCh)
	cpuBefore := procCPUTime()
	wallBefore := time.Now()
	time.Sleep(time.Duration(idleSec) * time.Second)
	cpuDelta := procCPUTime() - cpuBefore
	wallDelta := time.Since(wallBefore)
	idleCPUPct := (float64(cpuDelta) / float64(wallDelta)) * 100
	t.Logf("SOAK_IDLE_PRE: window=%s cpuTime=%s idleCPU=%.3f%%", wallDelta.Round(time.Millisecond), cpuDelta.Round(time.Millisecond), idleCPUPct)

	// Live edit/add/remove loop.
	tempGoPath := filepath.Join(repoPath, "backend/internal/service/soak_probe_tmp.go")
	tempTSPath := filepath.Join(repoPath, "frontend/src/renderer/lib/soakProbeTmp.ts")
	existingGoPath := filepath.Join(repoPath, "backend/internal/service/crew/jobs.go")
	origGoBytes, err := os.ReadFile(existingGoPath)
	if err != nil {
		t.Fatalf("read %s: %v", existingGoPath, err)
	}
	defer func() {
		_ = os.Remove(tempGoPath)
		_ = os.Remove(tempTSPath)
		_ = os.WriteFile(existingGoPath, origGoBytes, 0o644)
	}()

	var latencies []time.Duration
	maxHeapMB := startHeapMB
	maxDBBytes := startDBBytes
	maxGoroutines := runtime.NumGoroutine()
	deadline := time.Now().Add(time.Duration(soakSec) * time.Second)
	cycle := 0
	lastLog := time.Now()

	for time.Now().Before(deadline) {
		cycle++
		drainEvents(evCh)
		mutStart := time.Now()
		switch cycle % 5 {
		case 1:
			// Add a new Go file
			content := fmt.Sprintf("package service\n\n// soak cycle %d\nfunc SoakHelper%d() int { return %d }\n", cycle, cycle, cycle)
			if err := os.WriteFile(tempGoPath, []byte(content), 0o644); err != nil {
				t.Fatalf("write tempGo: %v", err)
			}
		case 2:
			// Add a new TS file
			content := fmt.Sprintf("// soak cycle %d\nexport function soakHelper%d(): number { return %d; }\n", cycle, cycle, cycle)
			if err := os.WriteFile(tempTSPath, []byte(content), 0o644); err != nil {
				t.Fatalf("write tempTS: %v", err)
			}
		case 3:
			// Edit existing Go file (append comment)
			mod := append(append([]byte(nil), origGoBytes...), []byte(fmt.Sprintf("\n// soak-edit-%d\n", cycle))...)
			if err := os.WriteFile(existingGoPath, mod, 0o644); err != nil {
				t.Fatalf("edit existingGo: %v", err)
			}
		case 4:
			// Remove temporary Go + TS files
			_ = os.Remove(tempGoPath)
			_ = os.Remove(tempTSPath)
		case 0:
			// Restore existing Go file
			if err := os.WriteFile(existingGoPath, origGoBytes, 0o644); err != nil {
				t.Fatalf("restore existingGo: %v", err)
			}
		}

		// Wait up to 15s for the live ready event (includes 1.5s debounce).
		readyAt, ok := waitForReady(evCh, 15*time.Second)
		if !ok {
			t.Fatalf("cycle %d: timed out waiting 15s for watcher ready event", cycle)
		}
		lat := readyAt.Sub(mutStart)
		latencies = append(latencies, lat)
		if lat > 10*time.Second {
			t.Errorf("cycle %d: refresh latency %s exceeded 10s safety ceiling", cycle, lat)
		}

		if cycle%10 == 0 {
			runtime.GC()
		}
		runtime.ReadMemStats(&ms)
		hMB := float64(ms.HeapAlloc) / (1024 * 1024)
		if hMB > maxHeapMB {
			maxHeapMB = hMB
		}
		dbB := sqliteTotalBytes(dataDir)
		if dbB > maxDBBytes {
			maxDBBytes = dbB
		}
		if g := runtime.NumGoroutine(); g > maxGoroutines {
			maxGoroutines = g
		}

		if time.Since(lastLog) >= 60*time.Second || soakSec < 60 {
			t.Logf("SOAK_TICK cycle=%d elapsed=%s lat=%s heapMB=%.1f dbMB=%.2f goroutines=%d",
				cycle, time.Since(t0).Round(time.Second), lat.Round(time.Millisecond),
				hMB, float64(dbB)/(1024*1024), runtime.NumGoroutine(),
			)
			lastLog = time.Now()
		}

		// Pause between cycles (~8s in 30-min soak, 1s in smoke).
		pause := 8 * time.Second
		if soakSec < 60 {
			pause = 500 * time.Millisecond
		}
		if rem := time.Until(deadline); rem < pause {
			break
		}
		time.Sleep(pause)
	}

	// Post-soak idle CPU check.
	drainEvents(evCh)
	cpuPostBefore := procCPUTime()
	wallPostBefore := time.Now()
	time.Sleep(time.Duration(idleSec) * time.Second)
	cpuPostDelta := procCPUTime() - cpuPostBefore
	wallPostDelta := time.Since(wallPostBefore)
	postIdleCPUPct := (float64(cpuPostDelta) / float64(wallPostDelta)) * 100

	runtime.GC()
	runtime.ReadMemStats(&ms)
	endHeapMB := float64(ms.HeapAlloc) / (1024 * 1024)
	endDBBytes := sqliteTotalBytes(dataDir)

	// Verify queries remain healthy after soak.
	if _, err := svc.Overview(ctx, "ao", ""); err != nil {
		t.Fatalf("post-soak Overview failed: %v", err)
	}
	if hits, err := svc.Search(ctx, "ao", "", "ApprovePlan", 5); err != nil || len(hits) == 0 {
		t.Fatalf("post-soak Search failed: hits=%d err=%v", len(hits), err)
	}

	sorted := append([]time.Duration(nil), latencies...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	p50 := sorted[len(sorted)/2]
	p95 := sorted[(len(sorted)*95)/100]
	maxLat := sorted[len(sorted)-1]
	// Subtract 1.5s debounce to show pure refresh compute as well as total wall latency.
	t.Logf("SOAK_SUMMARY: cycles=%d wall=%s latP50=%s latP95=%s latMax=%s heapStartMB=%.1f heapEndMB=%.1f heapMaxMB=%.1f dbStartMB=%.2f dbEndMB=%.2f dbMaxMB=%.2f maxGoroutines=%d preIdleCPU=%.3f%% postIdleCPU=%.3f%%",
		len(latencies), time.Since(t0).Round(time.Second),
		p50.Round(time.Millisecond), p95.Round(time.Millisecond), maxLat.Round(time.Millisecond),
		startHeapMB, endHeapMB, maxHeapMB,
		float64(startDBBytes)/(1024*1024), float64(endDBBytes)/(1024*1024), float64(maxDBBytes)/(1024*1024),
		maxGoroutines, idleCPUPct, postIdleCPUPct,
	)

	// Guard against unbounded heap, SQLite, or goroutine growth across the soak.
	if endHeapMB > startHeapMB+256 {
		t.Fatalf("heap grew unexpectedly: start=%.1fMB end=%.1fMB", startHeapMB, endHeapMB)
	}
	if startDBBytes > 0 && endDBBytes > startDBBytes*3+8*1024*1024 {
		t.Fatalf("SQLite DB grew unexpectedly: start=%dB end=%dB", startDBBytes, endDBBytes)
	}
	if maxGoroutines > 200 {
		t.Fatalf("goroutine count exceeded ceiling: max=%d", maxGoroutines)
	}
}

func drainEvents(ch <-chan codemap.Event) {
	for {
		select {
		case <-ch:
		default:
			return
		}
	}
}

func waitForReady(ch <-chan codemap.Event, timeout time.Duration) (time.Time, bool) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case ev := <-ch:
			if ev.Kind == "updated" {
				return time.Now(), true
			}
		case <-timer.C:
			return time.Time{}, false
		}
	}
}
