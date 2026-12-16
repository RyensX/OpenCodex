//! 接收客户端运行日志，无界面模式也可通过该通道持久化计数。
use super::{Attachment, Instance, Locale};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Activity {
    message: Option<String>,
    message_en: Option<String>,
    counter: Option<String>,
}

impl Attachment {
    pub(super) async fn activity(&self, instance: &Instance, root: &Path, payload: &Value) {
        let Ok(event) = serde_json::from_str::<Activity>(payload.as_str().unwrap_or("")) else {
            return;
        };
        let mut message = event.message.unwrap_or_default();
        let mut message_en = event.message_en.unwrap_or_default();
        if let Some(key) = event.counter {
            if let Err(error) = super::increment(root.to_owned(), key).await {
                message = format!("计数保存失败：{error}");
                message_en = format!("Failed to save count: {error}");
            }
        }
        if message.is_empty() {
            return;
        }
        self.log(instance, message, message_en).await;
    }

    pub(super) async fn log(&self, instance: &Instance, message: String, message_en: String) {
        let mut logs = self.diagnostics.write().await;
        logs.push(json!({
            "time":crate::auth::now(),
            "message":format!("{} {message}", instance.display_name(Locale::Chinese)),
            "messageEn":format!("{} {message_en}", instance.display_name(Locale::English))
        }));
        if logs.len() > 200 {
            logs.remove(0);
        }
    }
}
