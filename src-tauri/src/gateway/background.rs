//! 宿主事件转发与过期清理，各循环使用网关统一的停止信号。
use super::Gateway;
use crate::{auth::now, enhancements::token_usage::PriceSnapshot};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::watch;

// 价格与版本提示共用设置广播，桌面端和网页端同步刷新。
pub(super) async fn sync_enhancements(
    g: Arc<Gateway>,
    mut prices: watch::Receiver<Arc<PriceSnapshot>>,
    mut releases: watch::Receiver<Option<String>>,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            _ = stop.changed() => break,
            result = releases.changed() => {
                if result.is_err() { break; }
                g.publish_settings().await;
            }
            result = prices.changed() => {
                if result.is_err() { break; }
                if g.settings.read().await["enhancements"]["tokenUsage"] == true {
                    g.publish_settings().await;
                }
            }
        }
    }
}

pub(super) async fn relay(
    g: Arc<Gateway>,
    mut events: tokio::sync::broadcast::Receiver<Arc<Value>>,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            _ = stop.changed() => break,
            frame = events.recv() => {
                match frame {
                    Ok(frame) => {
                        if frame["op"] == "route" {
                            g.publish_route(frame["value"].clone()).await;
                        } else if frame["op"] == "release-opened" {
                            if let Some(version) = frame["version"].as_str() {
                                g.mark_release_opened(version).await;
                            }
                        } else if frame["op"] == "attached" {
                            g.reset_changed.notify_one();
                            g.attachment.update_settings(g.enhancement_settings().await).await;
                            let records = g.routes.lock().await.clone();
                            for record in records { g.attachment.route(&record).await; }
                        } else if frame["op"] == "detached" {
                            g.close_all(1012, "Runtime reconnecting").await;
                        } else if let Some(host) = frame.get("host") {
                            if let Some(id) = host["client"].as_str() {
                                g.deliver_host(id, frame["runtime"].as_str(), host).await;
                            }
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => g.invalidate_host_stream().await,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}

pub(super) async fn sweep(g: Arc<Gateway>, mut stop: watch::Receiver<bool>) {
    let mut timer = tokio::time::interval(std::time::Duration::from_secs(15));
    loop {
        tokio::select! {
            _ = stop.changed() => break,
            _ = timer.tick() => {
                let expired: Vec<_> = g.connections.claims.lock().await.iter()
                    .filter(|(_, (_, at))| *at < now()).map(|(id, _)| id.clone()).collect();
                for id in expired {
                    g.connections.claims.lock().await.remove(&id);
                    let _ = g.native(json!({"op":"release","client":id})).await;
                }
                g.connections.used.lock().await.retain(|_, at| *at > now());
                g.tickets.lock().await.retain(|_, t| t.expires > now());
                g.sweep_connections().await;
            }
        }
    }
}
