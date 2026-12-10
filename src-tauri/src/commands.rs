//! Tauri 命令边界，保持命令名称与前端参数格式不变。
use crate::app::AppState;
use serde_json::Value;
use std::sync::Arc;
use tauri::Manager;
// 保存面板默认打开系统下载目录，用户可另选位置。
#[tauri::command]
pub async fn export_logs(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<AppState>>,
    contents: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let locale = state.locale().await;
    let path = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_directory(window.path().download_dir().map_err(|e| e.to_string())?)
        .set_title(locale.text("launcher.logs.export"))
        .set_file_name(locale.text("launcher.logs.fileName"))
        .add_filter(locale.text("launcher.logs.fileType"), &["txt"])
        .blocking_save_file();
    let Some(path) = path else { return Ok(false) };
    tokio::fs::write(path.into_path().map_err(|e| e.to_string())?, contents)
        .await
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn status(state: tauri::State<'_, Arc<AppState>>) -> Result<Value, String> {
    Ok(state.snapshot().await)
}
#[tauri::command]
pub async fn action(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    action: String,
    payload: Option<Value>,
) -> Result<Value, String> {
    match state.execute(app, action, payload).await {
        Ok(value) => Ok(value),
        Err(error) => Err(error.localized(state.locale().await).into_owned()),
    }
}
