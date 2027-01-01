//! 通过当前用户的 procfs 识别桌面主进程，不依赖 ps 的输出格式。
use super::Process;
use crate::error::{err, Error, Result};
use std::{fs, os::unix::fs::MetadataExt, path::Path};

pub fn executable() -> Result<String> {
    // 优先使用发行包中的实际二进制，避免命中 PATH 内的同名 CLI。
    [
        "/usr/lib/chatgpt/ChatGPT",
        "/usr/lib/codex/Codex",
        "/opt/ChatGPT/ChatGPT",
        "/opt/Codex/Codex",
    ]
    .into_iter()
    .find_map(|path| configured(Path::new(path)).ok())
    .ok_or(Error::message("process.errors.codexNotFound"))
}

fn packaged(exe: &Path) -> bool {
    exe.parent()
        .is_some_and(|dir| dir.join("resources/app.asar").is_file())
}

// 启动和发现使用相同的安装布局。解析软链接后才能与 /proc/<pid>/exe 比较。
pub(super) fn configured(path: &Path) -> Result<String> {
    let invalid = || Error::message("process.errors.executableMissing");
    if !path.is_absolute() {
        return Err(invalid());
    }
    let exe = fs::canonicalize(path).map_err(|_| invalid())?;
    if !desktop_name(&exe)
        || !packaged(&exe)
        || !exe
            .metadata()
            .is_ok_and(|m| m.is_file() && m.mode() & 0o111 != 0)
    {
        return Err(invalid());
    }
    exe.into_os_string().into_string().map_err(|_| invalid())
}

pub(super) fn select<'a>(
    rows: &'a [Process],
    i: &crate::config::Instance,
) -> Result<Option<&'a Process>> {
    let daily = i.kind == "daily";
    let exe = (daily && !i.executable.is_empty())
        .then(|| configured(Path::new(&i.executable)))
        .transpose()?;
    // 自定义实例按数据目录识别，切换安装版本后仍须保护原目录。
    let mut matches = rows.iter().filter(|p| match (&p.profile, daily) {
        (None, true) => exe.as_ref().is_none_or(|path| path == &p.executable),
        (Some(path), false) => {
            Path::new(path) == Path::new(&i.profile)
                || fs::canonicalize(path).is_ok_and(|actual| {
                    fs::canonicalize(&i.profile).is_ok_and(|expected| actual == expected)
                })
        }
        _ => false,
    });
    let first = matches.next();
    if matches.next().is_some() {
        return Err(Error::message("process.errors.multipleMatchingProcesses"));
    }
    Ok(first)
}

fn started(stat: &str) -> Option<[u32; 2]> {
    // comm 可含空格和右括号。跳过它后从第 3 字段数到第 22 字段 starttime。
    let ticks: u64 = stat
        .rsplit_once(')')?
        .1
        .split_whitespace()
        .nth(19)?
        .parse()
        .ok()?;
    Some([ticks as u32, (ticks >> 32) as u32])
}

fn desktop_name(exe: &Path) -> bool {
    matches!(
        exe.file_name().and_then(|x| x.to_str()),
        Some("ChatGPT" | "Codex")
    )
}

fn parse(pid: u32, exe: &Path, cmdline: &str, start: [u32; 2]) -> Option<Process> {
    // 内核以 NUL 分隔参数，保留 profile 路径中的空格。
    let args = cmdline
        .split_terminator('\0')
        .map(str::to_owned)
        .collect::<Vec<_>>();
    // Linux 版 ChatGPT 会把整个命令行写回 argv[0]，主进程的 CDP
    // 端口和子进程的 --type 都可能在这里。按长选项边界保留路径内空格。
    let args = if args.len() == 1 && args[0].contains(" --") {
        let mut parts = args[0].split(" --");
        let mut restored = vec![parts.next()?.to_owned()];
        for part in parts {
            match part.split_once(' ') {
                Some((name, value)) if !name.contains('=') => {
                    restored.push(format!("--{name}"));
                    restored.push(value.to_owned());
                }
                _ => restored.push(format!("--{part}")),
            }
        }
        restored
    } else {
        args
    };
    let mut process = super::desktop_process(pid, exe.to_str()?.into(), &args)?;
    process.started = Some(start);
    Some(process)
}

fn incomplete() -> Error {
    Error::message("process.linux.errors.incompleteSnapshot")
}

fn inspect(dir: &Path, uid: u32) -> Result<Option<Process>> {
    let Some(pid) = dir
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.parse().ok())
    else {
        return Ok(None);
    };
    match dir.metadata() {
        Ok(meta) if meta.uid() == uid => {}
        Ok(_) => return Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(err(e)),
    }
    let exe = match fs::read_link(dir.join("exe")) {
        Ok(path) => path,
        Err(_) => {
            // 僵尸进程已释放文件。其他程序可能限制读取 exe，只对疑似桌面进程报错。
            let stat = match fs::read_to_string(dir.join("stat")) {
                Ok(stat) => stat,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound && !dir.exists() => {
                    return Ok(None)
                }
                Err(_) => return Err(incomplete()),
            };
            let (name, state) = stat.rsplit_once(')').ok_or_else(incomplete)?;
            if !state.starts_with(" Z") && (name.ends_with("(ChatGPT") || name.ends_with("(Codex"))
            {
                return Err(incomplete());
            }
            return Ok(None);
        }
    };
    // 升级后内核会给旧文件加后缀，不能据此认定实例已退出。
    if let Some(old) = exe.to_str().and_then(|s| s.strip_suffix(" (deleted)")) {
        if desktop_name(Path::new(old)) {
            return Err(incomplete());
        }
    }
    if !desktop_name(&exe) {
        return Ok(None);
    }
    if !packaged(&exe) {
        return Err(incomplete());
    }
    let stat = || {
        fs::read_to_string(dir.join("stat"))
            .ok()
            .and_then(|s| started(&s))
    };
    let start = stat().ok_or_else(incomplete)?;
    let cmd = fs::read_to_string(dir.join("cmdline")).map_err(|_| incomplete())?;
    // 读取期间 PID 被复用、参数不可解码或进程正在退出时，禁止据此删除或重启。
    if cmd.is_empty() || exe.to_str().is_none() || stat() != Some(start) {
        return Err(incomplete());
    }
    Ok(parse(pid, &exe, &cmd, start))
}

pub fn list() -> Result<Vec<Process>> {
    let uid = fs::metadata("/proc/self").map_err(err)?.uid();
    let mut rows = Vec::new();
    for entry in fs::read_dir("/proc").map_err(err)? {
        if let Some(process) = inspect(&entry.map_err(err)?.path(), uid)? {
            rows.push(process);
        }
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    const APP: &str = "/usr/lib/chatgpt/ChatGPT";

    #[test]
    fn distinguishes_main_child_and_cli() {
        let main = parse(42, Path::new(APP), "ChatGPT\0", [3, 0]).unwrap();
        assert_eq!(
            (main.profile, main.port, main.started),
            (None, None, Some([3, 0]))
        );
        assert!(parse(
            42,
            Path::new(APP),
            "/usr/lib/chatgpt/ChatGPT --type=zygote --no-zygote-sandbox\0",
            [3, 0]
        )
        .is_none());
        assert!(parse(42, Path::new(APP), "ChatGPT\0--type=renderer\0", [3, 0]).is_none());
        assert!(!desktop_name(Path::new("/usr/lib/chatgpt/resources/codex")));
    }

    #[test]
    fn validates_installations_and_refuses_incomplete_snapshots() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join("42");
        fs::create_dir_all(&dir).unwrap();
        let uid = dir.metadata().unwrap().uid();
        let exe = root.join("ChatGPT");
        fs::write(&exe, "").unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(configured(&exe).is_err());
        fs::create_dir(root.join("resources")).unwrap();
        fs::write(root.join("resources/app.asar"), "").unwrap();
        symlink(&exe, root.join("alias")).unwrap();
        assert_eq!(
            configured(&root.join("alias")).unwrap(),
            exe.to_str().unwrap()
        );
        symlink(&exe, dir.join("exe")).unwrap();
        fs::write(
            dir.join("stat"),
            format!("42 (ChatGPT) S {}42", "0 ".repeat(18)),
        )
        .unwrap();
        assert!(inspect(&dir, uid).is_err());
        fs::write(dir.join("cmdline"), "ChatGPT\0").unwrap();
        assert_eq!(inspect(&dir, uid).unwrap().unwrap().pid, 42);
        fs::remove_file(dir.join("exe")).unwrap();
        assert!(inspect(&dir, uid).is_err());
        symlink(root.join("ChatGPT (deleted)"), dir.join("exe")).unwrap();
        assert!(inspect(&dir, uid).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn selects_by_executable_or_profile_and_rejects_ambiguity() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(root.join("resources")).unwrap();
        fs::write(root.join("resources/app.asar"), "").unwrap();
        let exe = root.join("Codex");
        // 创建可执行的空测试文件，测试不启动任何程序。
        use std::os::unix::fs::PermissionsExt;
        fs::write(&exe, "").unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        let rows = [
            parse(1, Path::new(APP), "ChatGPT", [1, 0]).unwrap(),
            parse(2, &exe.canonicalize().unwrap(), "Codex", [2, 0]).unwrap(),
            parse(
                3,
                Path::new(APP),
                "ChatGPT\0--user-data-dir=/tmp/work",
                [3, 0],
            )
            .unwrap(),
        ];
        let mut i: crate::config::Instance = serde_json::from_value(serde_json::json!({
            "id":"default", "name":"Default", "kind":"daily", "port":19334,
            "executable":"", "profile":"", "home":""
        }))
        .unwrap();
        assert!(select(&rows, &i).is_err());
        i.executable = exe.to_str().unwrap().into();
        assert_eq!(select(&rows, &i).unwrap(), Some(&rows[1]));
        assert_eq!(select(&rows[..1], &i).unwrap(), None);
        i.kind = "custom".into();
        i.profile = "/tmp/work".into();
        assert_eq!(select(&rows, &i).unwrap(), Some(&rows[2]));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn parses_rewritten_main_title() {
        let title = "/usr/lib/chatgpt/ChatGPT --remote-debugging-address=127.0.0.1 --remote-debugging-port=19334\0";
        let p = parse(42, Path::new(APP), title, [3, 0]).unwrap();
        assert_eq!(p.port, Some(19334));
        assert_eq!(p.profile, None);
        let p = parse(
            43,
            Path::new(APP),
            "ChatGPT --user-data-dir=/tmp/my profile --remote-debugging-port 19335\0",
            [4, 0],
        )
        .unwrap();
        assert_eq!(p.profile.as_deref(), Some("/tmp/my profile"));
        assert_eq!(p.port, Some(19335));
    }

    #[test]
    fn preserves_profile_and_port() {
        for args in [
            "ChatGPT\0--user-data-dir=/tmp/my profile\0--remote-debugging-port=19334\0",
            "ChatGPT\0--user-data-dir\0/tmp/my profile\0--remote-debugging-port\x0019334\0",
        ] {
            let p = parse(1, Path::new(APP), args, [1, 0]).unwrap();
            assert_eq!(p.profile.as_deref(), Some("/tmp/my profile"));
            assert_eq!(p.port, Some(19334));
        }
    }

    // 仅在已经登录图形桌面并运行默认实例的主机上显式执行。
    #[test]
    #[ignore = "requires a running Linux desktop instance"]
    fn detects_running_desktop() {
        let installed = executable().unwrap();
        let rows = list().unwrap();
        let mut daily = rows
            .iter()
            .filter(|p| p.executable == installed && p.profile.is_none());
        let main = daily.next().expect("desktop main process");
        assert!(daily.next().is_none());
        println!("Desktop PID {} CDP {:?}", main.pid, main.port);
    }

    #[test]
    fn identifies_reused_pids() {
        let stat = format!("42 (a) b) S {}4294967298 9", "0 ".repeat(18));
        assert_eq!(started(&stat), Some([2, 1]));
        assert_eq!(started("42 (a) S"), None);
    }
}
