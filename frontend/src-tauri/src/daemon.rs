use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaemonStatus {
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub executable_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ipv6_loopback: Option<bool>,
}

impl DaemonStatus {
    fn starting(message: &str) -> Self {
        Self {
            state: "starting".into(),
            port: None,
            pid: None,
            executable_path: None,
            message: Some(message.into()),
            code: None,
            ipv6_loopback: None,
        }
    }

    fn stopped() -> Self {
        Self {
            state: "stopped".into(),
            port: None,
            pid: None,
            executable_path: None,
            message: None,
            code: None,
            ipv6_loopback: None,
        }
    }

    fn error(code: &str, message: String) -> Self {
        Self {
            state: "error".into(),
            port: None,
            pid: None,
            executable_path: None,
            message: Some(message),
            code: Some(code.into()),
            ipv6_loopback: None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunFileInfo {
    pid: u32,
    port: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadyzPayload {
    status: String,
    pid: Option<u32>,
    executable_path: Option<String>,
    ipv6_loopback: Option<bool>,
}

struct Inner {
    status: DaemonStatus,
    child: Option<Child>,
    spawned_by_us: bool,
    starting: bool,
}

#[derive(Clone)]
pub struct DaemonSupervisor {
    inner: Arc<Mutex<Inner>>,
    app: AppHandle,
}

impl DaemonSupervisor {
    pub fn new(app: AppHandle) -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                status: DaemonStatus::starting("Starting Agent Orchestrator daemon…"),
                child: None,
                spawned_by_us: false,
                starting: false,
            })),
            app,
        }
    }

    pub fn status(&self) -> DaemonStatus {
        self.inner.lock().unwrap().status.clone()
    }

    fn set_status(&self, next: DaemonStatus) {
        {
            let mut guard = self.inner.lock().unwrap();
            guard.status = next.clone();
        }
        let _ = self.app.emit("ao:daemon-status", next);
    }

    pub fn start_async(&self) {
        {
            let mut guard = self.inner.lock().unwrap();
            if guard.starting {
                return;
            }
            guard.starting = true;
        }
        let sup = self.clone();
        thread::spawn(move || {
            sup.ensure_running();
            let mut guard = sup.inner.lock().unwrap();
            guard.starting = false;
        });
    }

    pub fn stop(&self) -> DaemonStatus {
        let (port, mut child, spawned_by_us) = {
            let mut guard = self.inner.lock().unwrap();
            (guard.status.port, guard.child.take(), guard.spawned_by_us)
        };
        if spawned_by_us {
            if let Some(p) = port {
                let _ = http_post_loopback(p, "/shutdown");
            }
            if let Some(ref mut c) = child {
                let deadline = Instant::now() + Duration::from_secs(3);
                while Instant::now() < deadline {
                    if let Ok(Some(_)) = c.try_wait() {
                        break;
                    }
                    thread::sleep(Duration::from_millis(50));
                }
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        let stopped = DaemonStatus::stopped();
        self.set_status(stopped.clone());
        stopped
    }

    pub fn restart(&self) -> DaemonStatus {
        self.stop();
        self.start_async();
        self.status()
    }

    fn ensure_running(&self) {
        let (data_dir, run_file) = resolve_ao_paths();
        let configured_port = env::var("AO_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(3001);

        // 1. Check existing running.json first so we attach cleanly if already up.
        if let Some(info) = read_run_file(&run_file) {
            if let Some(probe) = probe_readyz(info.port) {
                self.set_status(DaemonStatus {
                    state: "ready".into(),
                    port: Some(info.port),
                    pid: probe.pid.or(Some(info.pid)),
                    executable_path: probe.executable_path,
                    message: None,
                    code: None,
                    ipv6_loopback: probe.ipv6_loopback,
                });
                return;
            }
        }
        // Also probe the default/configured port directly in case running.json is elsewhere.
        if let Some(probe) = probe_readyz(configured_port) {
            self.set_status(DaemonStatus {
                state: "ready".into(),
                port: Some(configured_port),
                pid: probe.pid,
                executable_path: probe.executable_path,
                message: None,
                code: None,
                ipv6_loopback: probe.ipv6_loopback,
            });
            return;
        }

        // 2. Locate and spawn the Go `ao` daemon binary.
        let Some(binary) = resolve_daemon_binary() else {
            self.set_status(DaemonStatus::error(
                "binary_missing",
                "Could not find the Go daemon binary (frontend/daemon/ao). Run `bun run build:daemon` first.".into(),
            ));
            return;
        };

        if let Some(parent) = run_file.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::create_dir_all(&data_dir);

        self.set_status(DaemonStatus::starting("Starting Go daemon…"));

        let default_origins = if cfg!(debug_assertions) {
            "app://renderer,tauri://localhost,https://tauri.localhost,http://localhost:5173"
        } else {
            "app://renderer,tauri://localhost,https://tauri.localhost"
        };
        let allowed_origins =
            env::var("AO_ALLOWED_ORIGINS").unwrap_or_else(|_| default_origins.into());

        let mut cmd = Command::new(&binary);
        cmd.arg("daemon")
            .env("AO_DATA_DIR", &data_dir)
            .env("AO_RUN_FILE", &run_file)
            .env("AO_PORT", configured_port.to_string())
            .env("AO_ALLOWED_ORIGINS", allowed_origins)
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit());

        match cmd.spawn() {
            Ok(child) => {
                {
                    let mut guard = self.inner.lock().unwrap();
                    guard.child = Some(child);
                    guard.spawned_by_us = true;
                }
                let deadline = Instant::now() + Duration::from_secs(20);
                while Instant::now() < deadline {
                    let port = read_run_file(&run_file)
                        .map(|i| i.port)
                        .unwrap_or(configured_port);
                    if let Some(probe) = probe_readyz(port) {
                        self.set_status(DaemonStatus {
                            state: "ready".into(),
                            port: Some(port),
                            pid: probe.pid,
                            executable_path: probe.executable_path,
                            message: None,
                            code: None,
                            ipv6_loopback: probe.ipv6_loopback,
                        });
                        return;
                    }
                    let exited = {
                        let mut guard = self.inner.lock().unwrap();
                        if let Some(ref mut c) = guard.child {
                            matches!(c.try_wait(), Ok(Some(_)))
                        } else {
                            true
                        }
                    };
                    if exited {
                        self.set_status(DaemonStatus::error(
                            "exited",
                            "Go daemon exited before becoming ready.".into(),
                        ));
                        return;
                    }
                    thread::sleep(Duration::from_millis(120));
                }
                self.set_status(DaemonStatus::error(
                    "not_ready",
                    format!("Timed out waiting for Go daemon on port {configured_port}."),
                ));
            }
            Err(err) => {
                self.set_status(DaemonStatus::error(
                    "spawn_failed",
                    format!("Failed to start {}: {err}", binary.display()),
                ));
            }
        }
    }
}

fn resolve_ao_paths() -> (PathBuf, PathBuf) {
    let home = env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let ao_root = home.join(".ao");
    let data_dir = env::var_os("AO_DATA_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| ao_root.join("data"));
    let run_file = env::var_os("AO_RUN_FILE")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            if env::var_os("AO_DATA_DIR")
                .filter(|v| !v.is_empty())
                .is_some()
            {
                data_dir.join("running.json")
            } else {
                ao_root.join("running.json")
            }
        });
    (data_dir, run_file)
}

fn resolve_daemon_binary() -> Option<PathBuf> {
    if let Some(explicit) = env::var_os("AO_DAEMON_BIN").filter(|v| !v.is_empty()) {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    let bin_name = if cfg!(windows) { "ao.exe" } else { "ao" };
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            // Packaged macOS bundle: Contents/MacOS/<app> -> Contents/Resources/daemon/ao
            let bundled = dir.join("../Resources/daemon").join(bin_name);
            if bundled.is_file() {
                return Some(bundled);
            }
            let sibling = dir.join("daemon").join(bin_name);
            if sibling.is_file() {
                return Some(sibling);
            }
        }
    }
    // Dev checkout fallback: frontend/daemon/ao relative to src-tauri or repo root.
    for candidate in [
        PathBuf::from("daemon").join(bin_name),
        PathBuf::from("../daemon").join(bin_name),
        PathBuf::from("frontend/daemon").join(bin_name),
    ] {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn read_run_file(path: &Path) -> Option<RunFileInfo> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn probe_readyz(port: u16) -> Option<ReadyzPayload> {
    let body = http_get_loopback(port, "/readyz")?;
    let payload: ReadyzPayload = serde_json::from_str(&body).ok()?;
    if payload.status == "ready" {
        Some(payload)
    } else {
        None
    }
}

fn http_get_loopback(port: u16, path: &str) -> Option<String> {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
    let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    let (head, body) = raw.split_once("\r\n\r\n")?;
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        return None;
    }
    Some(body.to_string())
}

fn http_post_loopback(port: u16, path: &str) -> Option<()> {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300)).ok()?;
    let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(req.as_bytes()).ok()?;
    Some(())
}
