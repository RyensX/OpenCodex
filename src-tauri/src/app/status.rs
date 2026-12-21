//! 管理器状态快照；诊断收集时机与现有轮询行为一致。
use super::{AppState, Locale, RuntimeEntry};
use crate::network::{access_url, lan_addresses};
use crate::{config, process};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, LazyLock, Mutex,
    },
};
use tauri::Emitter;
use tokio::sync::Notify;

// 连续变化只保留实例 ID，发送时读取最新运行状态。
static CHANGED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);
static READY: Notify = Notify::const_new();
static REVISION: AtomicU64 = AtomicU64::new(1);

pub(crate) fn instance_changed(id: &str) {
    let mut changed = CHANGED.lock().unwrap();
    if changed.insert(id.to_owned()) && changed.len() == 1 {
        READY.notify_one();
    }
}

impl RuntimeEntry {
    // 快照与增量共享动态字段，进程、版本、网络地址只在完整校准时读取。
    async fn runtime(entry: Option<&Self>, locale: Locale) -> Value {
        if let Some(entry) = entry {
            let gateway = &entry.service.gateway;
            let connection = gateway.attachment.status(locale).await;
            let (clients, connections) = gateway.connections().await;
            json!({
                "running":true,"connection":connection,"connections":connections,"clients":clients,
                "startedAt":entry.started_at,"uptimeSeconds":entry.started.elapsed().as_secs_f64()
            })
        } else {
            json!({
                "running":false,"connection":{"phase":"stopped","message":locale.text("attachment.status.disconnected")},
                "connections":[],"clients":0,"startedAt":null,"uptimeSeconds":0
            })
        }
    }
}

impl AppState {
    pub async fn publish_changes(self: Arc<Self>, app: tauri::AppHandle) {
        loop {
            READY.notified().await;
            let ids = std::mem::take(&mut *CHANGED.lock().unwrap());
            let locale = self.locale().await;
            let mut runtimes = serde_json::Map::new();
            // 与完整快照在同一把锁内分配版本，避免旧响应覆盖新推送。
            let running = self.running.lock().await;
            let revision = REVISION.fetch_add(1, Ordering::Relaxed);
            for id in ids {
                let runtime = RuntimeEntry::runtime(running.get(&id), locale).await;
                runtimes.insert(id, runtime);
            }
            drop(running);
            let _ = app.emit_to(
                "main",
                "instances-changed",
                json!({"revision":revision,"runtimes":runtimes}),
            );
        }
    }

    // 每个实例持有自己的网关与生命周期，停止一个实例不遍历其他网关。
    pub(super) async fn collect_diagnostics(&self, entry: &RuntimeEntry) {
        let entries =
            std::mem::take(&mut *entry.service.gateway.attachment.diagnostics.write().await);
        self.append_logs(entries).await;
    }

    pub(super) async fn append_logs(&self, entries: Vec<Value>) {
        let mut logs = self.logs.lock().await;
        logs.extend(entries);
        logs.sort_by_key(|entry| entry["time"].as_u64().unwrap_or(0));
        if logs.len() > 200 {
            let excess = logs.len() - 200;
            logs.drain(..excess);
        }
    }
    pub async fn snapshot(&self) -> Value {
        let (config, locale) = {
            let store = self.store.lock().await;
            (store.public(), store.config.language.resolve())
        };
        let instances = config["instances"].as_array().unwrap();
        // 每次刷新只读取一次进程列表，本机按钮跟随本地进程变化。
        let processes = process::list();
        // 同一轮快照中的局域网实例共用网卡列表。
        let addresses = instances
            .iter()
            .any(|i| i["lan"] == true)
            .then(lan_addresses)
            .unwrap_or_default();
        let running = self.running.lock().await;
        let mut runtimes = serde_json::Map::new();
        let revision = REVISION.fetch_add(1, Ordering::Relaxed);
        let mut clients = 0;
        let mut connected = 0;
        for instance in instances {
            let id = instance["id"].as_str().unwrap();
            let options = if instance["lan"] == true {
                addresses.as_slice()
            } else {
                &[]
            };
            let url = access_url(
                options,
                instance["lanAddress"].as_str(),
                instance["webPort"].as_u64().unwrap() as u16,
            );
            let entry = running.get(id);
            if let Some(entry) = entry {
                self.collect_diagnostics(entry).await;
            }
            let mut value = RuntimeEntry::runtime(entry, locale).await;
            value["url"] = json!(url);
            value["lanAddresses"] = json!(options);
            clients += value["clients"].as_u64().unwrap();
            if value["connection"]["phase"] == "attached" {
                connected += 1;
            }
            let original: config::Instance = serde_json::from_value(instance.clone()).unwrap();
            let local = processes
                .as_ref()
                .map_err(Clone::clone)
                .and_then(|rows| process::select(rows, &original));
            // 已启动实例使用匹配进程的路径，未启动实例使用自身配置的启动路径。
            let path = match &local {
                Ok(Some(process)) => Some(process.executable.clone()),
                Ok(None) => process::executable(&original).ok(),
                Err(_) => None,
            };
            if let Some(path) = path {
                #[cfg(windows)]
                let observed = if let Some(entry) = running.get(id) {
                    entry
                        .service
                        .gateway
                        .attachment
                        .live
                        .read()
                        .await
                        .as_ref()
                        .and_then(|live| live.runtime_version.clone())
                } else {
                    None
                };
                #[cfg(not(windows))]
                let observed = None;
                value["installedVersion"] =
                    json!(self.versions.lock().await.lookup(&path, observed.as_ref()));
            }
            if instance["kind"] == "daily" {
                let phase = match local {
                    Ok(None) => "stopped",
                    Ok(Some(p)) if p.port.is_some() => "ready",
                    Ok(Some(_)) => "needs-cdp",
                    Err(reason) => {
                        value["localStateError"] = json!(reason.localized(locale));
                        "unknown"
                    }
                };
                value["localState"] = json!(phase);
            }
            runtimes.insert(id.into(), value);
        }
        let clock = self.uptime.lock().await;
        let uptime = (clock.0 + clock.1.map(|t| t.elapsed()).unwrap_or_default()).as_secs_f64();
        let message = match locale {
            crate::locale::Locale::Chinese => "message",
            crate::locale::Locale::English => "messageEn",
        };
        let logs: Vec<_> = self
            .logs
            .lock()
            .await
            .iter()
            .map(|entry| json!({"time":entry["time"],"message":entry[message]}))
            .collect();
        json!({"revision":revision,"config":config,"runtimes":runtimes,"summary":{"runningInstances":running.len(),"connectedInstances":connected,"connections":clients,"uptimeSeconds":uptime},"logs":logs,"tokenPricingUpdatedAt":self.prices.snapshot().map(|s| s.updated_at)})
    }
}
