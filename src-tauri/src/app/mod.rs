//! 应用状态的唯一所有者，子模块分别维护操作、生命周期与状态展示。
mod actions;
pub(crate) mod enhancements;
mod instances;
mod rules;
mod settings;
mod status;
pub(crate) use status::instance_changed;
#[cfg(test)]
mod tests;
pub mod tray;
use crate::{
    auth, config::Store, enhancements::token_usage::Prices, gateway, locale::Locale, process,
};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Arc, time::Instant};
use tokio::sync::Mutex;
struct RuntimeEntry {
    service: gateway::Running,
    started: Instant,
    started_at: u64,
}
pub struct AppState {
    pub prices: Arc<Prices>,
    store: Mutex<Store>,
    running: Mutex<HashMap<String, RuntimeEntry>>,
    versions: Mutex<process::VersionCache>,
    operations: Mutex<()>,
    logs: Mutex<Vec<Value>>,
    uptime: Mutex<(std::time::Duration, Option<Instant>)>,
}
impl AppState {
    pub fn new(store: Store) -> Self {
        let prices = Prices::new(
            store.root.clone(),
            store.config.settings["enhancements"]["tokenUsage"] == true,
        );
        Self {
            prices,
            store: Mutex::new(store),
            running: Mutex::new(HashMap::new()),
            versions: Mutex::default(),
            operations: Mutex::new(()),
            logs: Mutex::new(vec![]),
            uptime: Mutex::new((std::time::Duration::ZERO, None)),
        }
    }
    pub async fn locale(&self) -> Locale {
        self.store.lock().await.config.language.resolve()
    }
    async fn log(&self, chinese: String, english: String) {
        let mut logs = self.logs.lock().await;
        // 保留两种文案，切换语言时历史日志随界面更新。
        logs.push(json!({"time":auth::now(),"message":chinese,"messageEn":english}));
        if logs.len() > 200 {
            logs.remove(0);
        }
    }
}
