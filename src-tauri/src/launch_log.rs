//! 仅在启动器操作期间收集同步进程调用的诊断信息，后台状态查询不写日志。
use crate::{auth, config::Instance, error::Result, locale::Locale};
use serde_json::{json, Value};
use std::{cell::RefCell, future::Future, path::Path, sync::LazyLock};

#[derive(Default)]
struct Trace {
    entries: Vec<Value>,
    failure: Option<(String, String)>,
}

tokio::task_local! {
    static EVENTS: RefCell<Trace>;
}

pub async fn capture<T>(operation: impl Future<Output = Result<T>>) -> (Result<T>, Vec<Value>) {
    EVENTS
        .scope(RefCell::default(), async {
            let result = operation.await;
            if let Err(error) = &result {
                let (zh, en) = EVENTS
                    .with(|events| events.borrow_mut().failure.take())
                    .unwrap_or_else(|| ("操作".into(), "Operation".into()));
                record(|| {
                    (
                        format!("{zh}失败：{}", error.localized(Locale::Chinese)),
                        format!("{en} failed: {}", error.localized(Locale::English)),
                    )
                });
            }
            (result, take())
        })
        .await
}

pub fn take() -> Vec<Value> {
    EVENTS
        .try_with(|events| std::mem::take(&mut events.borrow_mut().entries))
        .unwrap_or_default()
}

// 仅保存失败步骤，交由操作入口统一追加原始错误，避免重启轮询时重复写入。
pub fn failure(context: impl FnOnce() -> (String, String)) {
    let _ = EVENTS.try_with(|events| events.borrow_mut().failure = Some(context()));
}

// 轮询中允许临时读取失败，下一轮及超时结果不沿用上一次的错误位置。
pub fn clear_failure() {
    let _ = EVENTS.try_with(|events| events.borrow_mut().failure = None);
}

pub fn port_failure(port: u16, error: &std::io::Error) {
    failure(|| {
        (
            format!("检查 CDP 端口 {port}（{error}）"),
            format!("Checking CDP port {port} ({error})"),
        )
    });
}

pub fn directory_failure(dir: &str) {
    failure(|| {
        let dir = path(dir);
        (
            format!("创建目录 {dir}"),
            format!("Creating directory {dir}"),
        )
    });
}

pub fn record(message: impl FnOnce() -> (String, String)) {
    let _ = EVENTS.try_with(|events| {
        let (zh, en) = message();
        let mut trace = events.borrow_mut();
        trace.failure = None;
        // 启动前会复核相同进程，连续相同的检测结果只保留一次。
        if trace
            .entries
            .last()
            .is_some_and(|last| last["message"] == zh)
        {
            return;
        }
        trace
            .entries
            .push(json!({"time": auth::now(), "message": zh, "messageEn": en}));
    });
}

// 仅记录选定的路径，隐藏用户主目录，避免导出命令行、环境变量和 PowerShell 原始输出。
pub fn path(value: impl AsRef<Path>) -> String {
    static USERS: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?i)([/\\](?:users|home)[/\\])[^/\\]+").unwrap());
    let mut text = value.as_ref().to_string_lossy().into_owned();
    if let Some(home) = std::env::home_dir() {
        text = text.replace(home.to_string_lossy().as_ref(), "~");
    }
    USERS.replace_all(&text, "${1}***").into_owned()
}

fn platform() -> String {
    #[cfg(windows)]
    let os = format!(
        "{} ({})",
        sysinfo::System::long_os_version().unwrap_or_else(|| "Windows".into()),
        sysinfo::System::kernel_version().unwrap_or_default()
    );
    #[cfg(target_os = "macos")]
    let os = format!(
        "macOS {}",
        objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersionString()
    );
    #[cfg(not(any(windows, target_os = "macos")))]
    let os = std::env::consts::OS;
    format!("{os} {}", std::env::consts::ARCH)
}

pub fn begin(instance: &Instance) {
    record(|| {
        let system = platform();
        let kind = &instance.kind;
        (
            format!(
                "检查实例「{}」的进程（{kind}，{system}）",
                instance.display_name(Locale::Chinese)
            ),
            format!(
                "Checking processes for “{}” ({kind}, {system})",
                instance.display_name(Locale::English)
            ),
        )
    });
}
