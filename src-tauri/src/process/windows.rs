use super::Process;
use crate::error::{err, Error, Result};
use crate::launch_log as log;
use std::path::Path;
#[cfg(windows)]
use std::{path::PathBuf, process::Command};

fn desktop_name(name: &str) -> bool {
    ["Codex.exe", "ChatGPT.exe"]
        .iter()
        .any(|n| name.eq_ignore_ascii_case(n))
}

// sysinfo 返回 Windows 已经分词的参数，保留带空格的目录和独立参数边界。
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
pub(super) fn same_path(a: &str, b: &str) -> bool {
    let normalize = |s: &str| s.replace('/', "\\").trim_end_matches('\\').to_lowercase();
    normalize(a) == normalize(b)
}
fn is_desktop(path: &Path) -> Result<bool> {
    // 启动和枚举共用安装目录判定；权限错误须上报给停止和删除调用方。
    if !path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(desktop_name)
    {
        return Ok(false);
    }
    let resources = path
        .parent()
        .ok_or(Error::message(
            "process.windows.errors.invalidExecutablePath",
        ))?
        .join("resources");
    match std::fs::metadata(&resources) {
        Ok(meta) => Ok(meta.is_dir()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => {
            log::failure(|| {
                let path = log::path(&resources);
                (
                    format!("读取安装目录 {path}"),
                    format!("Reading installation directory {path}"),
                )
            });
            Err(err(e))
        }
    }
}
// 已按进程名筛选过候选项，缺失或截断的映像路径不能作为进程不存在的依据。
fn candidate_desktop(path: Option<&Path>) -> Result<Option<&Path>> {
    let exe = path
        .filter(|p| {
            p.is_absolute()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(desktop_name)
        })
        .ok_or(Error::message(
            "process.windows.errors.candidatePathUnknown",
        ))?;
    Ok(is_desktop(exe)?.then_some(exe))
}
pub(super) fn configured(path: &Path) -> Result<String> {
    if !path.is_absolute() || !path.is_file() || !is_desktop(path)? {
        return Err(Error::message(
            "process.windows.errors.selectInstalledClient",
        ));
    }
    let resolved = dunce::canonicalize(path)
        .inspect_err(|_| {
            log::failure(|| {
                let path = log::path(path);
                (
                    format!("解析路径 {path} "),
                    format!("Resolving path {path}"),
                )
            })
        })
        .map_err(err)?;
    if !is_desktop(&resolved)? {
        return Err(Error::message("process.windows.errors.unrecognizedClient"));
    }
    Ok(resolved.display().to_string())
}
fn same_location(a: &Path, b: &Path) -> Result<bool> {
    if !a.is_absolute() || !b.is_absolute() {
        return Err(Error::message("process.windows.errors.relativePathUnknown"));
    }
    // 比较卷和文件标识，目录联接、扩展路径以及大小写敏感目录均按实际对象处理。
    match same_file::is_same_file(a, b) {
        Ok(equal) => Ok(equal),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(a.as_os_str() == b.as_os_str()),
        Err(error) => Err(Error::with_values(
            "process.windows.errors.verifyInstancePath",
            [("detail", error.to_string())],
        )),
    }
}

pub(super) fn select<'a>(
    rows: &'a [Process],
    i: &crate::config::Instance,
) -> Result<Option<&'a Process>> {
    let daily = i.kind == "daily";
    let explicit = !i.executable.is_empty();
    let mut selected = None;
    for row in rows {
        let matches = match (&row.profile, daily) {
            (Some(profile), false) => same_location(Path::new(profile), Path::new(&i.profile))?,
            (None, true) => {
                !explicit || same_location(Path::new(&row.executable), Path::new(&i.executable))?
            }
            _ => false,
        };
        if matches && selected.replace(row).is_some() {
            return Err(Error::message(
                "process.windows.errors.multipleMatchingProcesses",
            ));
        }
    }
    // 已确认的运行进程可以直接停止。仅在查无匹配时检查旧配置能否被枚举。
    if selected.is_none() && explicit {
        let path = Path::new(&i.executable);
        if daily
            || !path.is_absolute()
            || !path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(desktop_name)
            || path.try_exists().map_err(err)?
        {
            configured(path)?;
        }
    }
    Ok(selected)
}
fn running_executable(rows: Vec<Process>) -> Result<Option<String>> {
    let mut paths = rows.into_iter().map(|row| row.executable);
    let first = paths.next();
    if let Some(path) = &first {
        if paths.any(|other| !same_path(path, &other)) {
            return Err(Error::message(
                "process.windows.errors.multipleInstallations",
            ));
        }
    }
    Ok(first)
}
#[cfg(windows)]
pub fn list() -> Result<Vec<Process>> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let session = system
        .process(Pid::from_u32(std::process::id()))
        .and_then(|p| p.session_id())
        .ok_or(Error::message(
            "process.windows.errors.currentSessionUnknown",
        ))?;
    let mut ids = Vec::new();
    for (pid, p) in system.processes() {
        if p.name().to_str().is_some_and(desktop_name)
            && p.session_id().ok_or(Error::message(
                "process.windows.errors.candidateSessionUnknown",
            ))? == session
        {
            ids.push(*pid);
        }
    }
    // 只读取候选桌面进程的路径和参数，不在每次状态刷新时启动 PowerShell。
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    // 同时刷新启动器自身，区分候选进程刚退出和整个进程快照读取失败。
    let current = Pid::from_u32(std::process::id());
    ids.push(current);
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&ids),
        true,
        ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::Always)
            .with_cmd(UpdateKind::Always),
    );
    ids.pop();
    if system.process(current).is_none() {
        return Err(Error::message("process.windows.errors.processListFailed"));
    }
    let mut rows = Vec::new();
    for pid in ids {
        let Some(p) = system.process(pid) else {
            continue;
        };
        let Some((image, started)) = process_image(pid.as_u32()).inspect_err(|_| {
            log::failure(|| {
                let pid = pid.as_u32();
                (
                    format!("读取进程信息 PID {pid}"),
                    format!("Reading process information for PID {pid}"),
                )
            })
        })?
        else {
            continue;
        };
        let Some(exe) = candidate_desktop(Some(&image))? else {
            continue;
        };
        let argv: Vec<_> = p
            .cmd()
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        if argv.is_empty() {
            // 受限渲染进程可能不允许读取命令行；只跳过已确认属于此桌面程序的子进程。
            if p.parent()
                .and_then(|pid| system.process(pid))
                .and_then(|p| p.exe())
                == Some(exe)
            {
                continue;
            }
            return Err(Error::message(
                "process.windows.errors.argumentsUnavailable",
            ));
        }
        if let Some(mut row) = desktop_process(pid.as_u32(), exe.display().to_string(), &argv) {
            row.started = Some(started);
            rows.push(row);
        }
    }
    Ok(rows)
}
#[cfg(windows)]
fn process_image(pid: u32) -> Result<Option<(PathBuf, [u32; 2])>> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::{
        Foundation::{ERROR_INVALID_PARAMETER, FILETIME},
        System::Threading::{
            GetProcessTimes, OpenProcess, QueryFullProcessImageNameW,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
    };
    // 保留 FILETIME 的两部分，经过前端 JSON 二次确认也不丢失精度。
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
            return Ok(None);
        }
        return Err(err(error));
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
    if unsafe {
        GetProcessTimes(
            handle.as_raw_handle(),
            &mut created,
            &mut exited,
            &mut kernel,
            &mut user,
        )
    } == 0
    {
        return Err(err(std::io::Error::last_os_error()));
    }
    if exited.dwLowDateTime != 0 || exited.dwHighDateTime != 0 {
        return Ok(None);
    }
    // 模块列表在进程退出时先被卸载；从同一内核句柄读取映像名和创建时间。
    let mut buffer = vec![0u16; 32768];
    let mut size = buffer.len() as u32;
    if unsafe {
        QueryFullProcessImageNameW(handle.as_raw_handle(), 0, buffer.as_mut_ptr(), &mut size)
    } == 0
    {
        return Err(Error::with_values(
            "process.windows.errors.readImagePath",
            [
                ("pid", pid.to_string()),
                ("detail", std::io::Error::last_os_error().to_string()),
            ],
        ));
    }
    let image = PathBuf::from(OsString::from_wide(&buffer[..size as usize]));
    Ok(Some((
        image,
        [created.dwLowDateTime, created.dwHighDateTime],
    )))
}

#[cfg(windows)]
pub(super) fn shutdown(target: &Process) -> Result<()> {
    use windows_sys::Win32::{Foundation::FILETIME, System::RestartManager::*};
    let [low, high] = target
        .started
        .ok_or(Error::message("process.windows.errors.creationTimeMissing"))?;
    let identity = RM_UNIQUE_PROCESS {
        dwProcessId: target.pid,
        ProcessStartTime: FILETIME {
            dwLowDateTime: low,
            dwHighDateTime: high,
        },
    };
    let mut session = 0;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    let check = |code: u32| {
        if code == 0 {
            Ok(())
        } else {
            Err(Error::with_values(
                "process.windows.errors.quitClient",
                [
                    ("pid", target.pid.to_string()),
                    (
                        "detail",
                        std::io::Error::from_raw_os_error(code as i32).to_string(),
                    ),
                ],
            ))
        }
    };
    unsafe {
        check(RmStartSession(&mut session, 0, key.as_mut_ptr()))?;
        // 仅向该进程发出系统级退出通知，不登记共享文件，不请求强制关闭或自动重启。
        let registered = RmRegisterResources(
            session,
            0,
            std::ptr::null(),
            1,
            &identity,
            0,
            std::ptr::null(),
        );
        let result = check(registered).and_then(|()| check(RmShutdown(session, 0, None)));
        RmEndSession(session);
        result
    }
}
#[cfg(windows)]
pub(super) fn system_command(name: &str) -> Result<Command> {
    use std::os::windows::process::CommandExt;
    let root = std::env::var_os("SystemRoot").ok_or(Error::message(
        "process.windows.errors.systemDirectoryMissing",
    ))?;
    let mut cmd = Command::new(PathBuf::from(root).join("System32").join(name));
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW：后台查询不弹出控制台。
    Ok(cmd)
}
#[cfg(windows)]
pub(super) fn executable() -> Result<String> {
    if let Some(path) = running_executable(list()?)? {
        log::record(|| {
            (
                "使用运行中实例的安装路径".into(),
                "Using installation path from running instance".into(),
            )
        });
        return Ok(path);
    }
    for (env, prefix) in [("LOCALAPPDATA", "Programs"), ("ProgramFiles", "")] {
        if let Some(base) = std::env::var_os(env) {
            for name in ["Codex", "ChatGPT"] {
                let path = PathBuf::from(&base)
                    .join(prefix)
                    .join(name)
                    .join(format!("{name}.exe"));
                if path.is_file() && is_desktop(&path)? {
                    log::record(|| {
                        (
                            format!("在 {env} 下找到桌面程序"),
                            format!("Found desktop app under {env}"),
                        )
                    });
                    return Ok(path.display().to_string());
                }
            }
        }
    }
    // Store 安装路径包含版本号，从当前用户的包清单读取实际入口。
    const MANIFEST_ENTRIES: &str = r#"
        $ErrorActionPreference = 'Stop'
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        Get-AppxPackage -Name 'OpenAI.*' | Sort-Object PackageFullName | ForEach-Object {
            $dir = $_.InstallLocation
            (Get-AppxPackageManifest -Package $_.PackageFullName).Package.Applications.Application |
                ForEach-Object { if ($_.Executable) { Join-Path $dir $_.Executable } }
        }
    "#;
    log::record(|| {
        (
            "通过 PowerShell 查询 Microsoft Store 应用".into(),
            "Querying Microsoft Store apps via PowerShell".into(),
        )
    });
    let output = system_command(r"WindowsPowerShell\v1.0\powershell.exe")?
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            MANIFEST_ENTRIES,
        ])
        .output()
        .inspect_err(|_| {
            log::failure(|| {
                (
                    "执行 PowerShell 商店查询".into(),
                    "Running PowerShell Store query".into(),
                )
            })
        })
        .map_err(err)?;
    log::record(|| {
        let status = output.status;
        (
            format!("PowerShell 商店查询结果：{status}"),
            format!("PowerShell Store query: {status}"),
        )
    });
    if output.status.success() {
        for path in String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(Path::new)
        {
            if path.is_file() && is_desktop(path)? {
                log::record(|| {
                    (
                        "已找到 Microsoft Store 安装版本".into(),
                        "Found Microsoft Store installation".into(),
                    )
                });
                return Ok(path.display().to_string());
            }
        }
    }
    Err(Error::message("process.windows.errors.executableNotFound"))
}

// 仅在直接启动被拒后查询当前用户的包清单。未匹配时保留原来的创建进程错误。
#[cfg(windows)]
pub(super) fn activate_store_app(executable: &str, cdp_args: &[&str]) -> Option<Result<()>> {
    if !Path::new(executable)
        .components()
        .any(|part| part.as_os_str().eq_ignore_ascii_case("WindowsApps"))
    {
        return None;
    }
    // 同一包可能声明多个应用，只使用与本次启动路径一致的入口。路径通过环境变量传递。
    const FIND_AUMID: &str = r#"
        $ErrorActionPreference = 'Stop'
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        foreach ($pkg in (Get-AppxPackage -Name 'OpenAI.*')) {
            $manifest = Get-AppxPackageManifest -Package $pkg.PackageFullName
            foreach ($app in $manifest.Package.Applications.Application) {
                if ($app.Executable -and (Join-Path $pkg.InstallLocation $app.Executable) -eq $env:OPENCODEX_STORE_EXE) {
                    $pkg.PackageFamilyName + '!' + $app.Id
                    exit 0
                }
            }
        }
    "#;
    log::record(|| {
        (
            "直接启动被拒绝（os error 5），正在匹配商店应用入口".into(),
            "Direct launch denied (os error 5), looking up Store app entry".into(),
        )
    });
    let output = system_command(r"WindowsPowerShell\v1.0\powershell.exe")
        .ok()?
        .env("OPENCODEX_STORE_EXE", executable)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            FIND_AUMID,
        ])
        .output()
        .ok()?;
    let id = String::from_utf8_lossy(&output.stdout);
    let id = id.trim();
    if !output.status.success() || id.is_empty() {
        log::record(|| {
            (
                format!("未匹配商店应用入口（{}）", output.status),
                format!("No matching Store app entry ({})", output.status),
            )
        });
        return None;
    }

    log::record(|| {
        (
            format!("通过 Windows 激活商店应用 {id}"),
            format!("Activating Store app {id} via Windows"),
        )
    });
    // 这里只传递两个不含空格的 CDP 参数。是否接入成功仍由原有的进程与端口发现流程判断。
    Some(match activate_application(id, &cdp_args.join(" ")) {
        Ok(pid) => {
            log::record(|| {
                (
                    format!("商店应用已激活，PID {pid}，等待 CDP 连接"),
                    format!("Store app activated, PID {pid}, waiting for CDP"),
                )
            });
            Ok(())
        }
        Err(error) => {
            log::failure(|| ("激活商店应用".into(), "Activating Store app".into()));
            Err(err(error))
        }
    })
}

#[cfg(windows)]
fn activate_application(id: &str, args: &str) -> windows::core::Result<u32> {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::RPC_E_CHANGED_MODE,
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_LOCAL_SERVER,
                COINIT_MULTITHREADED,
            },
            UI::Shell::{ApplicationActivationManager, IApplicationActivationManager, AO_NONE},
        },
    };

    // 当前线程可能已由宿主初始化为 STA，沿用已有的 COM 模型，仅配对释放本次成功的初始化。
    unsafe {
        let init = CoInitializeEx(None, COINIT_MULTITHREADED);
        if init != RPC_E_CHANGED_MODE {
            init.ok()?;
        }
        let result = CoCreateInstance::<_, IApplicationActivationManager>(
            &ApplicationActivationManager,
            None,
            CLSCTX_LOCAL_SERVER,
        )
        .and_then(|manager| {
            manager.ActivateApplication(&HSTRING::from(id), &HSTRING::from(args), AO_NONE)
        });
        if init.is_ok() {
            CoUninitialize();
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_windows_instances_and_renderer() {
        let row = |args: &[&str]| {
            desktop_process(
                12,
                "Codex.exe".into(),
                &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            )
        };
        assert!(desktop_name("CODEX.EXE"));
        assert!(row(&[]).is_none());
        assert!(row(&["Codex.exe", "--type=renderer"]).is_none());
        assert!(row(&["Codex.exe"]).unwrap().profile.is_none());
        let custom = row(&[
            "Codex.exe",
            "--user-data-dir",
            r"C:\用户\Work A",
            "--remote-debugging-port=19335",
        ])
        .unwrap();
        assert_eq!(custom.port, Some(19335));
        let profile = custom.profile.unwrap();
        assert!(same_path(&profile, "c:/用户/work a/"));
        assert!(!same_path(&profile, "c:/用户/work ab"));
    }
    #[test]
    fn launch_and_discovery_use_the_same_install_layout() {
        assert!(candidate_desktop(None).is_err());
        assert!(candidate_desktop(Some(Path::new(""))).is_err());
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(dir.join("resources")).unwrap();
        for (name, allowed) in [("Codex.exe", true), ("Renamed.exe", false)] {
            let exe = dir.join(name);
            std::fs::write(&exe, b"fixture").unwrap();
            assert_eq!(configured(&exe).is_ok(), allowed);
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn different_running_installations_require_explicit_selection() {
        let row = |path: &str| desktop_process(1, path.into(), &[path.into()]).unwrap();
        for paths in [["A", "B"], ["B", "A"]] {
            assert!(running_executable(paths.map(row).into()).is_err());
        }
        assert_eq!(
            running_executable(vec![row("A"), row("A")])
                .unwrap()
                .as_deref(),
            Some("A")
        );
    }
    #[test]
    fn profile_alias_survives_a_client_update() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let profile = root.join("profile");
        let alias = root.join("alias");
        std::fs::create_dir_all(&profile).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&profile, &alias).unwrap();
        #[cfg(windows)]
        assert!(system_command("cmd.exe")
            .unwrap()
            .current_dir(&root)
            .args(["/d", "/c", "mklink", "/J", "alias", "profile"])
            .output()
            .unwrap()
            .status
            .success());

        let instance = crate::config::Instance {
            id: "custom-a".into(),
            name: "A".into(),
            description: String::new(),
            kind: "custom".into(),
            port: 19335,
            web_port: 19449,
            access_password: None,
            session_duration_hours: crate::config::default_session_duration_hours(),
            lan: false,
            lan_address: None,
            executable: root.join("old/Codex.exe").display().to_string(),
            profile: profile.display().to_string(),
            home: root.join("home").display().to_string(),
        };
        // 停止和删除共用 select：旧安装路径已失效，目录别名仍应定位到同一进程。
        let row = Process {
            pid: 12,
            started: Some([42, 0]),
            executable: root.join("new/Codex.exe").display().to_string(),
            profile: Some(alias.display().to_string()),
            port: Some(19335),
        };
        let rows = [row];
        assert_eq!(select(&rows, &instance).unwrap(), Some(&rows[0]));
        assert!(select(&[], &instance).unwrap().is_none());
        #[cfg(windows)]
        assert!(same_location(&std::fs::canonicalize(&profile).unwrap(), &profile).unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn exited_process_with_open_handle_is_not_a_candidate() {
        // Child 保留 Windows 句柄，模拟快照仍能看到刚退出进程的情况。
        let mut child = system_command("cmd.exe")
            .unwrap()
            .args(["/d", "/c", "exit 0"])
            .spawn()
            .unwrap();
        child.wait().unwrap();
        assert!(process_image(child.id()).unwrap().is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn restarts_and_stops_a_resident_desktop_process() {
        use super::super::{find, restart, stop_custom};
        use std::{fs, time::Duration};
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(root.join("resources")).unwrap();
        fs::create_dir(root.join("profile")).unwrap();
        let source = root.join("tray.cs");
        fs::write(
            &source,
            include_str!("../../../test/fixtures/windows-tray.cs"),
        )
        .unwrap();
        let compiler = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join(r"Microsoft.NET\Framework64\v4.0.30319\csc.exe");
        let exe = root.join("Codex.exe");
        assert!(Command::new(compiler)
            .current_dir(&root)
            .args([
                "/nologo",
                "/target:winexe",
                "/out:Codex.exe",
                "/reference:System.Windows.Forms.dll",
                "tray.cs"
            ])
            .status()
            .unwrap()
            .success());
        let port = std::net::TcpListener::bind(("127.0.0.1", 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let instance = crate::config::Instance {
            id: "tray-test".into(),
            name: "Tray".into(),
            description: String::new(),
            kind: "custom".into(),
            port,
            web_port: 0,
            access_password: None,
            session_duration_hours: crate::config::default_session_duration_hours(),
            lan: false,
            lan_address: None,
            executable: exe.display().to_string(),
            profile: root.join("profile").display().to_string(),
            home: root.join("home").display().to_string(),
        };
        let mut old = Command::new(exe)
            .arg(format!("--user-data-dir={}", instance.profile))
            .spawn()
            .unwrap();
        // ready 表明窗口已经处理过普通关闭请求，进程仍处于后台。
        let ready = |pid: u32| root.join(format!("{pid}.ready")).is_file();
        for _ in 0..100 {
            if ready(old.id()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(ready(old.id()));
        let expected = find(&instance).unwrap().unwrap();
        assert_eq!(expected.pid, old.id());
        assert!(expected.port.is_none());
        restart(&instance, expected).await.unwrap();
        old.wait().unwrap();
        let mut ready_with_port = false;
        for _ in 0..100 {
            if find(&instance)
                .unwrap()
                .is_some_and(|p| p.port == Some(port) && ready(p.pid))
            {
                ready_with_port = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(ready_with_port);
        stop_custom(&instance).await.unwrap();
        assert!(find(&instance).unwrap().is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn discovers_only_matching_desktop_processes_in_current_session() {
        use std::{fs, process::Stdio};
        // 独立目录中的三个测试进程分别模拟默认、独立和渲染进程。
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(dir.join("resources")).unwrap();
        let exe = dir.join("Codex.exe");
        fs::copy(system_command("cmd.exe").unwrap().get_program(), &exe).unwrap();
        let start = |args: &[&str]| {
            Command::new(&exe)
                .args(["/D", "/Q", "/K", "rem"])
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap()
        };
        let default = start(&[]);
        let custom = start(&[
            r"--user-data-dir=C:\用户\Work A",
            "--remote-debugging-port=19335",
        ]);
        let child = start(&["--type=renderer"]);
        let ids = [default.id(), custom.id(), child.id()];
        let result = list();
        for mut process in [default, custom, child] {
            drop(process.stdin.take());
            let _ = process.kill();
            process.wait().unwrap();
        }
        fs::remove_dir_all(dir).unwrap();
        let rows = result.unwrap();
        let find = |pid| rows.iter().find(|row| row.pid == pid);
        assert!(find(ids[0]).unwrap().profile.is_none());
        let independent = find(ids[1]).unwrap();
        assert_eq!(independent.profile.as_deref(), Some(r"C:\用户\Work A"));
        assert_eq!(independent.port, Some(19335));
        assert!(find(ids[2]).is_none());
    }
}
