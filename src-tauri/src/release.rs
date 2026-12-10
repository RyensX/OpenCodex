//! 启动器独立检查 GitHub 最新正式版，不占用实例操作锁。
use crate::app::AppState;
use serde::Deserialize;
use std::{
    sync::{Arc, LazyLock},
    time::Duration,
};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::watch;

// 只共享启动器检测到的版本，各实例独立决定是否显示提示。
static AVAILABLE: LazyLock<watch::Sender<Option<String>>> =
    LazyLock::new(|| watch::channel(None).0);

pub fn subscribe() -> watch::Receiver<Option<String>> {
    AVAILABLE.subscribe()
}

pub fn available() -> Option<String> {
    AVAILABLE.borrow().clone()
}

fn publish(version: Option<&str>) {
    AVAILABLE.send_if_modified(|current| {
        if current.as_deref() == version {
            return false;
        }
        *current = version.map(str::to_owned);
        true
    });
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
}

fn normalize_version(value: &str) -> &str {
    let tag = value.trim();
    tag.strip_prefix(['v', 'V']).unwrap_or(tag)
}

async fn latest_version(current: &str) -> Result<String, Box<dyn std::error::Error>> {
    let release = reqwest::Client::new()
        .get("https://api.github.com/repos/RyensX/OpenCodex/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", format!("OpenCodex/{current}"))
        .timeout(Duration::from_secs(15))
        .send()
        .await?
        .error_for_status()?
        .json::<Release>()
        .await?;
    Ok(normalize_version(&release.tag_name).to_owned())
}

#[tauri::command]
pub async fn check_release(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<bool, String> {
    // 沿用旧版规则，直接与应用包版本比较，远端标签非空且不同就提示。
    let current = app.package_info().version.to_string();
    let version = latest_version(&current).await.map_err(|e| e.to_string())?;
    if version.is_empty() || version == normalize_version(&current) {
        publish(None);
        return Ok(false);
    }
    publish(Some(&version));

    // 通知成功后记录版本，跨启动去重。卡片提示独立于系统通知。
    let marker = crate::root().join("last-notified-release");
    if tokio::fs::read_to_string(&marker).await.ok().as_ref() != Some(&version) {
        let locale = state.locale().await;
        let body = locale.format("launcher.update.notification", &[("version", &version)]);
        if app
            .notification()
            .builder()
            .title("OpenCodex")
            .body(body.into_owned())
            .show()
            .is_ok()
        {
            let _ = tokio::fs::write(marker, version).await;
        }
    }
    Ok(true)
}
