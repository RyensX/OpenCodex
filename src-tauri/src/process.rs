use crate::{
    config::Instance,
    error::{err, Error, Result},
    launch_log as log,
};
use serde::{Deserialize, Serialize};
use std::process::{Command, Stdio};
#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(windows, test))]
mod windows;
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Process {
    pub pid: u32,
    pub executable: String,
    pub profile: Option<String>,
    pub started: Option<[u32; 2]>,
    pub port: Option<u16>,
}
// Windows sysinfo 和 Linux procfs 都能提供独立参数，避免按空格拆分目录。
#[cfg(any(windows, target_os = "linux", test))]
fn desktop_process(pid: u32, executable: String, argv: &[String]) -> Option<Process> {
    let (_, args) = argv.split_first()?;
    if args
        .iter()
        .any(|a| a == "--type" || a.starts_with("--type="))
    {
        return None;
    }
    let option = |name: &str| {
        args.iter().enumerate().find_map(|(i, arg)| {
            if arg == name {
                Some(args.get(i + 1).map(String::as_str).unwrap_or(""))
            } else {
                arg.strip_prefix(name)?.strip_prefix('=')
            }
        })
    };
    Some(Process {
        pid,
        executable,
        started: None,
        profile: option("--user-data-dir").map(str::to_owned),
        port: option("--remote-debugging-port")
            .and_then(|s| s.parse().ok())
            .filter(|p| *p != 0),
    })
}
// 从主进程参数选择实例；日常实例不接受独立 profile。
#[cfg(any(target_os = "macos", test))]
pub fn parse(text: &str) -> Vec<Process> {
    let re = regex::Regex::new(
        r"^\s*(\d+)\s+(.+?/[^/]+\.app/Contents/MacOS/(?:ChatGPT|Codex))(?:\s+(.*))?$",
    )
    .unwrap();
    let port = regex::Regex::new(r"--remote-debugging-port(?:=|\s)(\d+)").unwrap();
    let profile = regex::Regex::new(r"--user-data-dir(?:=|\s)(.+?)(?:\s+--|$)").unwrap();
    text.lines()
        .filter_map(|line| {
            let m = re.captures(line)?;
            let args = m.get(3).map(|x| x.as_str()).unwrap_or("").to_string();
            let p = port.captures(&args).and_then(|x| x[1].parse().ok());
            Some(Process {
                pid: m[1].parse().ok()?,
                executable: m[2].to_string(),
                profile: profile
                    .captures(&args)
                    .map(|c| c[1].trim().trim_matches('"').to_string()),
                started: None,
                port: p,
            })
        })
        .collect()
}
#[cfg(target_os = "linux")]
pub use linux::list;
#[cfg(windows)]
pub use windows::list;
#[cfg(not(any(windows, target_os = "linux")))]
pub fn list() -> Result<Vec<Process>> {
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("/bin/ps")
            .args(["ax", "-o", "pid=,command="])
            .output()
            .map_err(err)?;
        Ok(parse(&String::from_utf8_lossy(&out.stdout)))
    }
    #[cfg(not(target_os = "macos"))]
    Err(Error::message("process.errors.unsupportedPlatform"))
}
// 状态、停止和删除共用选择逻辑；自定义进程由账号目录识别，与安装版本无关。
pub fn select<'a>(rows: &'a [Process], i: &Instance) -> Result<Option<&'a Process>> {
    #[cfg(target_os = "linux")]
    return linux::select(rows, i);
    #[cfg(not(any(windows, target_os = "linux")))]
    return Ok(rows.iter().find(|p| {
        if i.kind == "daily" {
            p.profile.is_none()
        } else {
            p.profile.as_deref() == Some(&i.profile)
        }
    }));
    #[cfg(windows)]
    windows::select(rows, i)
}
pub fn find(i: &Instance) -> Result<Option<Process>> {
    let found = select(&list()?, i)?.cloned();
    log::record(|| match &found {
        Some(p) => {
            let port = p.port.map(|n| n.to_string()).unwrap_or_else(|| "-".into());
            let exe = log::path(&p.executable);
            (
                format!("找到进程 PID {}，CDP 端口 {port}，{exe}", p.pid),
                format!("Found PID {}, CDP port {port}, {exe}", p.pid),
            )
        }
        None => (
            "未找到匹配的桌面进程".into(),
            "No matching desktop process".into(),
        ),
    });
    Ok(found)
}
pub fn executable(i: &Instance) -> Result<String> {
    if !i.executable.is_empty() {
        log::record(|| {
            let path = log::path(&i.executable);
            (
                format!("检查指定路径 {path}"),
                format!("Checking selected path {path}"),
            )
        });
        #[cfg(windows)]
        return windows::configured(std::path::Path::new(&i.executable));
        #[cfg(target_os = "linux")]
        return linux::configured(std::path::Path::new(&i.executable));
        #[cfg(not(any(windows, target_os = "linux")))]
        {
            if std::path::Path::new(&i.executable).is_file() {
                return Ok(i.executable.clone());
            }
            return Err(Error::message("process.errors.executableMissing"));
        }
    }
    #[cfg(windows)]
    return windows::executable();
    #[cfg(target_os = "linux")]
    return linux::executable();
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        for p in [
            "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
            "/Applications/Codex.app/Contents/MacOS/Codex",
        ] {
            if std::path::Path::new(p).exists() {
                return Ok(p.into());
            }
        }
        Err(Error::message("process.errors.codexNotFound"))
    }
}
#[derive(Serialize)]
pub struct InstalledVersion {
    version: Option<String>,
    modified_seconds: Option<u64>,
}
#[derive(Clone)]
pub struct RuntimeVersion {
    executable: String,
    modified: std::time::SystemTime,
    version: String,
}
impl RuntimeVersion {
    // 版本与读取时的安装文件绑定，避免客户端升级后复用旧进程的版本。
    #[cfg(any(windows, target_os = "linux", test))]
    pub fn from_value(executable: &str, value: serde_json::Value) -> Option<Self> {
        let version = value.as_str()?.trim();
        if version.is_empty() {
            return None;
        }
        Some(Self {
            executable: executable.into(),
            modified: std::fs::metadata(executable).ok()?.modified().ok()?,
            version: version.into(),
        })
    }
}
#[derive(Default)]
pub struct VersionCache(
    std::collections::HashMap<String, (std::time::SystemTime, InstalledVersion)>,
);

impl VersionCache {
    pub fn lookup(
        &mut self,
        path: &str,
        runtime: Option<&RuntimeVersion>,
    ) -> Option<&InstalledVersion> {
        let modified = std::fs::metadata(path).ok()?.modified().ok()?;
        let read = || {
            (
                modified,
                InstalledVersion {
                    version: product_version(path),
                    modified_seconds: modified
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()
                        .map(|d| d.as_secs()),
                },
            )
        };
        let entry = self.0.entry(path.to_owned()).or_insert_with(read);
        if entry.0 != modified {
            *entry = read();
        }
        // 断开后继续展示同一安装文件已确认的应用版本；其他安装路径不能覆盖它。
        if let Some(runtime) =
            runtime.filter(|version| version.executable == path && version.modified == modified)
        {
            entry.1.version = Some(runtime.version.clone());
        }
        Some(&entry.1)
    }
}
fn product_version(path: &str) -> Option<String> {
    // 按启动路径读取应用元数据，支持用户指定的客户端位置。
    #[cfg(target_os = "macos")]
    let output = {
        let plist = std::path::Path::new(&path)
            .parent()?
            .parent()?
            .join("Info.plist");
        Command::new("/usr/libexec/PlistBuddy")
            .args(["-c", "Print :CFBundleShortVersionString"])
            .arg(plist)
            .output()
            .ok()?
    };
    #[cfg(target_os = "macos")]
    return output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned());
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        None
    }
}
pub fn launch(i: &Instance) -> Result<()> {
    if find(i)?.is_some() {
        return Err(Error::message("process.errors.instanceAlreadyRunning"));
    }
    spawn_instance(i)
}
fn spawn_instance(i: &Instance) -> Result<()> {
    let probe = std::net::TcpListener::bind(("127.0.0.1", i.port))
        .inspect_err(|error| log::port_failure(i.port, error))
        .map_err(|_| Error::message("process.errors.cdpPortInUse"))?;
    drop(probe);
    log::record(|| {
        (
            format!("CDP 端口 {} 可用，查找桌面程序", i.port),
            format!("CDP port {} available, locating desktop app", i.port),
        )
    });
    let executable = executable(i)?;
    let mut cmd = Command::new(&executable);
    let port_arg = format!("--remote-debugging-port={}", i.port);
    let cdp_args = ["--remote-debugging-address=127.0.0.1", &port_arg];
    cmd.args(cdp_args)
        .env_remove("CODEX_HOME")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if i.kind == "custom" {
        std::fs::create_dir_all(&i.profile)
            .inspect_err(|_| log::directory_failure(&i.profile))
            .map_err(err)?;
        std::fs::create_dir_all(&i.home)
            .inspect_err(|_| log::directory_failure(&i.home))
            .map_err(err)?;
        cmd.arg(format!("--user-data-dir={}", i.profile))
            .env("CODEX_HOME", &i.home);
    }
    log::record(|| {
        let path = log::path(&executable);
        (
            format!("正在创建进程 {path}"),
            format!("Starting process {path}"),
        )
    });
    let child = cmd.spawn();
    // 商店激活无法指定独立的 CODEX_HOME，仅默认实例在直接启动被拒时尝试。
    #[cfg(windows)]
    if let Err(error) = &child {
        if i.kind == "daily" && error.raw_os_error() == Some(5) {
            if let Some(result) = windows::activate_store_app(&executable, &cdp_args) {
                return result;
            }
        }
    }
    let mut child = child
        .inspect_err(|_| {
            log::failure(|| {
                let path = log::path(&executable);
                (
                    format!("创建进程 {path} "),
                    format!("Starting process {path}"),
                )
            })
        })
        .map_err(err)?;
    log::record(|| {
        (
            format!("进程已创建，PID {}", child.id()),
            format!("Process started, PID {}", child.id()),
        )
    });
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
#[cfg(windows)]
async fn close(process: &Process) -> Result<()> {
    let target = process.clone();
    // Windows 会等待客户端处理退出通知，避免阻塞网关所在的异步线程。
    tokio::task::spawn_blocking(move || windows::shutdown(&target))
        .await
        .map_err(err)?
}
#[cfg(not(windows))]
async fn close(process: &Process) -> Result<()> {
    let mut command = Command::new("/bin/kill");
    command.arg("-TERM");
    let output = command.arg(process.pid.to_string()).output().map_err(err)?;
    if output.status.success() {
        Ok(())
    } else {
        Err(Error::message("process.errors.quitFailed"))
    }
}
#[derive(Debug, PartialEq)]
enum RestartStep {
    Wait,
    Launch,
    Connect(u16),
}

fn after_close(
    snapshot: Result<Vec<Process>>,
    instance: &Instance,
    original: &Process,
    retry_scan: bool,
) -> Result<RestartStep> {
    let rows = match snapshot {
        Ok(rows) => rows,
        Err(_) if retry_scan => return Ok(RestartStep::Wait),
        Err(error) => return Err(error),
    };
    // 先检查已确认的进程身份，再判断是否有接替它的实例。
    if rows
        .iter()
        .any(|p| p.pid == original.pid && p.started == original.started)
    {
        return Ok(RestartStep::Wait);
    }
    match select(&rows, instance)? {
        None => Ok(RestartStep::Launch),
        Some(Process {
            port: Some(port), ..
        }) => Ok(RestartStep::Connect(*port)),
        Some(_) => Err(Error::message("process.errors.reopenedWithoutCdp")),
    }
}
pub async fn restart(i: &Instance, expected: Process) -> Result<u16> {
    if find(i)?.as_ref() != Some(&expected) {
        return Err(Error::message("process.errors.reconfirmProcess"));
    }
    if let Some(port) = expected.port {
        return Ok(port);
    }
    // 对话框确认后仍复核进程身份；只正常退出，不强杀。
    let probe = std::net::TcpListener::bind(("127.0.0.1", i.port))
        .inspect_err(|error| log::port_failure(i.port, error))
        .map_err(|_| Error::message("process.errors.restartPortInUse"))?;
    drop(probe);
    log::record(|| {
        (
            format!("请求关闭进程 PID {}", expected.pid),
            format!("Requesting shutdown of PID {}", expected.pid),
        )
    });
    close(&expected).await.inspect_err(|_| {
        log::failure(|| {
            (
                format!("关闭进程 PID {} ", expected.pid),
                format!("Closing PID {}", expected.pid),
            )
        })
    })?;
    log::record(|| {
        (
            format!("已发送关闭请求，等待 PID {} 退出", expected.pid),
            format!(
                "Shutdown requested, waiting for PID {} to exit",
                expected.pid
            ),
        )
    });
    for attempt in 1..=100 {
        // 退出中的主进程或渲染进程可能短暂无法读取；只有完整快照才能决定是否启动。
        log::clear_failure();
        match after_close(
            list(),
            i,
            &expected,
            cfg!(any(windows, target_os = "linux")) && attempt < 100,
        )? {
            RestartStep::Connect(port) => return Ok(port),
            RestartStep::Launch => {
                let mut instance = i.clone();
                if instance.executable.is_empty()
                    && std::path::Path::new(&expected.executable).is_file()
                {
                    instance.executable = expected.executable.clone();
                }
                spawn_instance(&instance)?;
                return Ok(instance.port);
            }
            RestartStep::Wait => {}
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    Err(Error::with_values(
        "process.errors.pidStillRunning",
        [("pid", expected.pid.to_string())],
    ))
}
// 仅按独立 profile 关闭自定义实例，日常实例始终保留。
pub async fn stop_custom(i: &Instance) -> Result<()> {
    if i.kind != "custom" {
        return Ok(());
    }
    if let Some(expected) = find(i)? {
        if find(i)?.as_ref() != Some(&expected) {
            return Err(Error::message("process.errors.processChanged"));
        }
        close(&expected).await?;
        // 已确认该进程可被跟踪；继续按 profile 等待退出，也能发现同一实例重新启动。
        let mut tracked = i.clone();
        tracked.executable.clear();
        for _ in 0..100 {
            if find(&tracked)?.is_none() {
                return Ok(());
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        return Err(Error::message("process.errors.instanceStillRunning"));
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_cache_uses_runtime_application_version_and_invalidates_replaced_installation() {
        let root =
            std::env::temp_dir().join(format!("oc-runtime-version-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let exe = root.join("ChatGPT.exe");
        let other = root.join("Other.exe");
        std::fs::write(&exe, b"fixture").unwrap();
        std::fs::write(&other, b"fixture").unwrap();
        let path = exe.to_str().unwrap();
        // 用真实反馈中的不同版本证明缓存采用运行时值，不采用 MSIX 版本。
        std::fs::write(
            root.join("AppxManifest.xml"),
            r#"<Package><Identity Version="26.1201.5006.0" /></Package>"#,
        )
        .unwrap();
        let mut cache = VersionCache::default();
        assert!(cache.lookup(path, None).unwrap().version.is_none());
        let runtime = RuntimeVersion::from_value(path, serde_json::json!("26.1201.41126")).unwrap();
        assert_eq!(
            cache
                .lookup(path, Some(&runtime))
                .unwrap()
                .version
                .as_deref(),
            Some("26.1201.41126")
        );
        let date = cache.lookup(path, None).unwrap().modified_seconds;
        assert_eq!(
            cache.lookup(path, None).unwrap().version.as_deref(),
            Some("26.1201.41126")
        );
        let wrong = RuntimeVersion::from_value(
            other.to_str().unwrap(),
            serde_json::json!("another-version"),
        )
        .unwrap();
        assert_eq!(
            cache.lookup(path, Some(&wrong)).unwrap().version.as_deref(),
            Some("26.1201.41126")
        );
        let replacement_time = runtime.modified + std::time::Duration::from_secs(2);
        std::fs::File::options()
            .write(true)
            .open(&exe)
            .unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(replacement_time))
            .unwrap();
        assert!(cache
            .lookup(path, Some(&runtime))
            .unwrap()
            .version
            .is_none());
        assert_ne!(cache.lookup(path, None).unwrap().modified_seconds, date);
        let updated = RuntimeVersion::from_value(path, serde_json::json!("26.1202.42000")).unwrap();
        assert_eq!(
            cache
                .lookup(path, Some(&updated))
                .unwrap()
                .version
                .as_deref(),
            Some("26.1202.42000")
        );
        assert!(RuntimeVersion::from_value(path, serde_json::json!(null)).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn parses_daily_and_profiles() {
        let rows=parse("1 /Applications/ChatGPT.app/Contents/MacOS/ChatGPT\n2 /Applications/ChatGPT.app/Contents/MacOS/ChatGPT --user-data-dir=/tmp/work profile --remote-debugging-port=19335");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].port, Some(19335));
        let i = Instance {
            id: crate::config::DEFAULT_INSTANCE_ID.into(),
            name: "日常".into(),
            description: String::new(),
            kind: "daily".into(),
            port: 19334,
            web_port: 19448,
            access_password: None,
            session_duration_hours: crate::config::default_session_duration_hours(),
            lan: false,
            lan_address: None,
            executable: String::new(),
            profile: String::new(),
            home: String::new(),
        };
        assert_eq!(select(&rows, &i).unwrap(), Some(&rows[0]));
        let original = &rows[0];
        assert_eq!(
            after_close(Ok(rows.clone()), &i, original, false).unwrap(),
            RestartStep::Wait
        );
        assert_eq!(
            after_close(Ok(vec![]), &i, original, false).unwrap(),
            RestartStep::Launch
        );
        assert_eq!(
            after_close(Err("短暂不可读".into()), &i, original, true).unwrap(),
            RestartStep::Wait
        );
        assert_eq!(
            after_close(Err("权限不足".into()), &i, original, false)
                .unwrap_err()
                .to_string(),
            "权限不足"
        );
        let mut replacement = original.clone();
        replacement.started = Some([123, 0]);
        assert!(after_close(Ok(vec![replacement.clone()]), &i, original, false).is_err());
        replacement.port = Some(19334);
        assert_eq!(
            after_close(Ok(vec![replacement]), &i, original, false).unwrap(),
            RestartStep::Connect(19334)
        );
    }
}
