//! 管理器状态快照；诊断收集时机与现有轮询行为一致。
use super::{AppState, RuntimeEntry};
use crate::network::access_url;
use crate::{config, process};
use serde_json::{json, Value};
impl AppState {
    // 每个实例持有自己的网关与生命周期，停止一个实例不遍历其他网关。
    pub(super) async fn collect_diagnostics(&self, entry: &RuntimeEntry) {
        let entries =
            std::mem::take(&mut *entry.service.gateway.attachment.diagnostics.write().await);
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
        let running = self.running.lock().await;
        let mut runtimes = serde_json::Map::new();
        let mut clients = 0;
        let mut connected = 0;
        for instance in instances {
            let id = instance["id"].as_str().unwrap();
            let url = access_url(
                instance["lan"] == true,
                instance["webPort"].as_u64().unwrap() as u16,
            );
            let mut value = if let Some(entry) = running.get(id) {
                self.collect_diagnostics(entry).await;
                let connection = entry.service.gateway.attachment.status(locale).await;
                let count = entry.service.gateway.count().await;
                clients += count;
                if connection["phase"] == "attached" {
                    connected += 1;
                }
                json!({"running":true,"connection":connection,"connections":entry.service.gateway.connections().await,"clients":count,"startedAt":entry.started_at,"uptimeSeconds":entry.started.elapsed().as_secs_f64(),"url":url})
            } else {
                json!({"running":false,"connection":{"phase":"stopped","message":locale.text("attachment.status.disconnected")},"clients":0,"uptimeSeconds":0,"url":url})
            };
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
        json!({"config":config,"runtimes":runtimes,"summary":{"runningInstances":running.len(),"connectedInstances":connected,"connections":clients,"uptimeSeconds":uptime},"logs":logs,"tokenPricingUpdatedAt":self.prices.snapshot().updated_at})
    }
}
