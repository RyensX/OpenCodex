//! 启动器 JS 可调用的通用增强接口。
use super::AppState;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn enhancement_reply(
    state: State<'_, Arc<AppState>>,
    instance: String,
    owner: String,
    id: String,
    reply: Value,
) -> Result<bool, String> {
    // 只在读取句柄时持有实例表锁，重连前的回执不能进入新窗口。
    let attachment = {
        let running = state.running.lock().await;
        let Some(entry) = running.get(&instance) else {
            return Ok(false);
        };
        entry.service.gateway.attachment.clone()
    };
    let Some(live) = attachment.live.read().await.clone() else {
        return Ok(false);
    };
    if live.marker != owner {
        return Ok(false);
    }
    let expression = format!(
        "globalThis.__ocEnhancements?.owner==={} && globalThis.__ocEnhancements.acceptLauncher({},{reply})",
        json!(owner), json!(id)
    );
    Ok(matches!(
        live.cdp.eval(expression, live.main).await,
        Ok(Value::Bool(true))
    ))
}

#[tauri::command]
pub async fn increment_counter(state: State<'_, Arc<AppState>>, key: String) -> Result<(), String> {
    let root = state.store.lock().await.root.clone();
    crate::attachment::increment(root, key)
        .await
        .map_err(|error| error.to_string())
}
