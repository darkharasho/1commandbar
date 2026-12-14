//! Runs `op` through one long-lived shell that owns a pseudo-terminal.
//!
//! 1Password's CLI app integration remembers an approval per terminal
//! session, keyed on the controlling tty and the session leader. Without a
//! tty every `op` process counts as a new session and shows its own approval
//! dialog. A process that is its own session leader on a shared tty also
//! counts as new. So we keep one `sh` alive as the session leader on a PTY and
//! run every `op` call as its child: the user approves once, and the approval
//! holds until 1Password's 10-minute idle timeout (or a lock).

use crate::error::{AppError, AppResult};
use crate::op_cli::{clean_op_stderr, OpRunner};
use async_trait::async_trait;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

/// After this long without a result we assume 1Password is showing its
/// approval dialog and tell the UI.
const WAITING_AFTER: Duration = Duration::from_millis(1500);
/// Give up on a call (and restart the shell) after this long.
const CALL_TIMEOUT: Duration = Duration::from_secs(120);

pub type WaitingHook = Box<dyn Fn(bool) + Send + Sync>;

pub struct SystemOpRunner {
    shell: tokio::sync::Mutex<Option<OpShell>>,
    seq: AtomicU64,
    on_waiting: Option<WaitingHook>,
}

impl SystemOpRunner {
    pub fn new(on_waiting: Option<WaitingHook>) -> Self {
        Self {
            shell: tokio::sync::Mutex::new(None),
            seq: AtomicU64::new(0),
            on_waiting,
        }
    }

    fn set_waiting(&self, waiting: bool) {
        if let Some(hook) = &self.on_waiting {
            hook(waiting);
        }
    }
}

struct OpShell {
    child: Child,
    master: File,
    lines: UnboundedReceiver<String>,
    dir: PathBuf,
}

impl Drop for OpShell {
    fn drop(&mut self) {
        // The shell leads its own process group (job control is off), so this
        // also takes down an `op` that is still waiting for approval.
        unsafe { libc::kill(-(self.child.id() as i32), libc::SIGKILL) };
        let _ = self.child.wait();
    }
}

fn cvt(ret: libc::c_int) -> std::io::Result<libc::c_int> {
    if ret < 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(ret)
    }
}

fn op_env() -> Vec<(String, String)> {
    let home = std::env::var("HOME").unwrap_or_default();
    let base_path = std::env::var("PATH").unwrap_or_default();
    // /run/host/usr/bin covers rpm-ostree layered packages on Bazzite/Fedora Atomic
    let path = format!(
        "{home}/.local/bin:/usr/local/bin:/usr/bin:/bin:/run/host/usr/bin:/opt/1Password:{base_path}"
    );
    // Start from a clean env instead of inheriting the AppImage-polluted
    // parent env. Pass only what op needs to find its socket and authenticate.
    let mut env = vec![
        ("HOME".to_string(), home),
        ("PATH".to_string(), path),
        ("PS1".to_string(), String::new()),
        ("PS2".to_string(), String::new()),
        ("TERM".to_string(), "dumb".to_string()),
    ];
    for var in [
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "USER",
        "LOGNAME",
        "LANG",
        "LC_ALL",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "OP_SERVICE_ACCOUNT_TOKEN",
    ] {
        if let Ok(val) = std::env::var(var) {
            env.push((var.to_string(), val));
        }
    }
    env
}

/// Private scratch dir for op's output (tmpfs under XDG_RUNTIME_DIR, mode 0700).
fn scratch_dir() -> std::io::Result<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let base = std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join(format!("1commandbar-op-{}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
    Ok(dir)
}

impl OpShell {
    fn spawn() -> std::io::Result<Self> {
        let (mut master_fd, mut slave_fd) = (0, 0);
        cvt(unsafe {
            libc::openpty(
                &mut master_fd,
                &mut slave_fd,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
            )
        })?;
        let master = unsafe { OwnedFd::from_raw_fd(master_fd) };
        let slave = unsafe { OwnedFd::from_raw_fd(slave_fd) };
        cvt(unsafe { libc::fcntl(master.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC) })?;

        // No echo: the only thing we read back is our own marker line.
        unsafe {
            let mut t: libc::termios = std::mem::zeroed();
            cvt(libc::tcgetattr(slave.as_raw_fd(), &mut t))?;
            t.c_lflag &= !(libc::ECHO | libc::ECHONL);
            cvt(libc::tcsetattr(slave.as_raw_fd(), libc::TCSANOW, &t))?;
        }

        let mut cmd = Command::new("/bin/sh");
        cmd.env_clear()
            .envs(op_env())
            .current_dir(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
            .stdin(Stdio::from(slave.try_clone()?))
            .stdout(Stdio::from(slave.try_clone()?))
            .stderr(Stdio::from(slave));
        unsafe {
            cmd.pre_exec(|| {
                // New session with the PTY (already on fd 0) as controlling tty.
                cvt(libc::setsid())?;
                cvt(libc::ioctl(0, libc::TIOCSCTTY as _, 0))?;
                Ok(())
            });
        }
        let child = cmd.spawn()?;

        let master = File::from(master);
        let reader = master.try_clone()?;
        let (tx, lines) = unbounded_channel();
        std::thread::Builder::new()
            .name("op-shell-reader".into())
            .spawn(move || {
                for line in BufReader::new(reader).lines() {
                    let Ok(line) = line else { break };
                    if tx.send(line).is_err() {
                        break;
                    }
                }
            })?;

        let mut shell = Self {
            child,
            master,
            lines,
            dir: scratch_dir()?,
        };
        // Job control off so `op` stays in the shell's process group (Drop
        // kills the group); private files for op's output.
        shell.master.write_all(b"set +m; umask 077\n")?;
        tracing::info!("op shell started (pid {})", shell.child.id());
        Ok(shell)
    }
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Find `<marker><exit code>` in a line; the shell may prefix it with a prompt.
fn parse_marker(line: &str, marker: &str) -> Option<i32> {
    let rest = &line[line.find(marker)? + marker.len()..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

#[async_trait]
impl OpRunner for SystemOpRunner {
    async fn run(&self, args: &[&str]) -> AppResult<String> {
        // One op call at a time: every caller queues on this lock.
        let mut guard = self.shell.lock().await;
        if guard
            .as_mut()
            .is_some_and(|s| s.child.try_wait().ok().flatten().is_some())
        {
            *guard = None;
        }
        if guard.is_none() {
            *guard = Some(OpShell::spawn()?);
        }
        let shell = guard.as_mut().unwrap();

        let n = self.seq.fetch_add(1, Ordering::Relaxed);
        let out = shell.dir.join(format!("{n}.out"));
        let err = shell.dir.join(format!("{n}.err"));
        let marker = format!("__1CB_DONE_{n}_");
        let quoted: Vec<String> = args.iter().map(|a| sh_quote(a)).collect();
        let line = format!(
            "op {} >{} 2>{}; echo \"{marker}$?\"\n",
            quoted.join(" "),
            sh_quote(&out.to_string_lossy()),
            sh_quote(&err.to_string_lossy()),
        );
        shell.master.write_all(line.as_bytes())?;

        let result = {
            let wait_for_marker = async {
                while let Some(l) = shell.lines.recv().await {
                    if let Some(code) = parse_marker(&l, &marker) {
                        return Some(code);
                    }
                }
                None // shell died
            };
            tokio::pin!(wait_for_marker);

            let mut waiting = false;
            let result = tokio::select! {
                r = &mut wait_for_marker => Ok(r),
                _ = tokio::time::sleep(WAITING_AFTER) => {
                    waiting = true;
                    self.set_waiting(true);
                    tokio::time::timeout(CALL_TIMEOUT - WAITING_AFTER, &mut wait_for_marker).await
                }
            };
            if waiting {
                self.set_waiting(false);
            }
            result
        };

        let stdout = std::fs::read(&out).unwrap_or_default();
        let stderr = std::fs::read(&err).unwrap_or_default();
        let _ = std::fs::remove_file(&out);
        let _ = std::fs::remove_file(&err);

        let code = match result {
            Ok(Some(code)) => code,
            Ok(None) => {
                *guard = None;
                return Err(AppError::OpFailed("op shell exited unexpectedly".into()));
            }
            Err(_) => {
                *guard = None; // kills the stuck op with the shell
                return Err(AppError::OpFailed(
                    "Timed out waiting for 1Password approval".into(),
                ));
            }
        };

        let stderr = String::from_utf8_lossy(&stderr).to_string();
        if code == 127 && stderr.contains("not found") {
            return Err(AppError::OpNotFound);
        }
        if code != 0 {
            if stderr.contains("not currently signed in") || stderr.contains("session expired") {
                return Err(AppError::OpNotSignedIn);
            }
            return Err(AppError::OpFailed(clean_op_stderr(stderr.trim())));
        }
        Ok(String::from_utf8_lossy(&stdout).to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_single_quotes() {
        assert_eq!(sh_quote("a'b"), r"'a'\''b'");
        assert_eq!(sh_quote("abc"), "'abc'");
    }

    #[test]
    fn parses_marker_with_prompt_prefix() {
        assert_eq!(parse_marker("$ __1CB_DONE_3_0", "__1CB_DONE_3_"), Some(0));
        assert_eq!(
            parse_marker("__1CB_DONE_3_127\r", "__1CB_DONE_3_"),
            Some(127)
        );
        assert_eq!(
            parse_marker("echo \"__1CB_DONE_3_$?\"", "__1CB_DONE_3_"),
            None
        );
        assert_eq!(parse_marker("__1CB_DONE_31_0", "__1CB_DONE_3_"), None);
    }
}
