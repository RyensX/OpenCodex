//! 客户端与启动器之间的通用消息转发。宿主提供实例与挂载标识，业务由 JS 处理。
use super::Live;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::ipc::Channel;

// 主窗口重新加载后以新通道替换旧通道，所有实例使用同一接收端。
static CHANNEL: Mutex<Option<Channel<Value>>> = Mutex::new(None);

#[tauri::command]
pub fn connect_enhancements(channel: Channel<Value>) {
    *CHANNEL.lock().unwrap() = Some(channel);
}

pub(super) fn forward(live: &Live, instance: &str, payload: &Value) {
    let Ok(request) = serde_json::from_str::<Value>(payload.as_str().unwrap_or("")) else {
        return;
    };
    send(json!({"instance": instance, "owner": live.marker, "request": request}));
}

pub(super) fn disconnect(live: &Live) {
    send(json!({"owner": live.marker, "disconnected": true}));
}

fn send(message: Value) {
    let channel = CHANNEL.lock().unwrap().clone();
    if let Some(channel) = channel {
        let _ = channel.send(message);
    }
}
